// Offline only. Compile the checked-in policy, never a provider response.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mock } from "node:test";
import { parseArgs } from "node:util";
import { compiler, digest, invoke } from "./dream/runtime.mjs";
import { benchmark } from "./dream/turn-benchmark.mjs";
import { decideTurn } from "./dream/turn-built.mjs";
import { conversations, converse, runTypeScript } from "./dream/turn-fixtures.mjs";
import { boundedFrames } from "./dream/turn-frames.mjs";
import { runBloodLoop } from "./dream/turn-loop.mjs";
import { folded, precompute } from "./dream/turn-policy.mjs";
import { turnSource as source, turnTable } from "./dream/turn-table.mjs";
import { buildWorker, checkWorker, workerParity } from "./dream/turn-worker-checks.mjs";

const { values } = parseArgs({
	options: {
		trace: { type: "string" }, benchmark: { type: "string" },
		"worker-benchmark": { type: "string" }, "table-benchmark": { type: "string" },
	},
});
const workerOutput = values["worker-benchmark"];
const tableOutput = values["table-benchmark"];
assert.ok([values.benchmark, workerOutput, tableOutput].filter((v) => v !== undefined).length <= 1, "Select one benchmark per run");
const outputs = Object.values(values).map((path) => resolve(path));
assert.equal(new Set(outputs).size, outputs.length, "Trace and measurement files must differ");
for (const path of outputs) assert.ok(!existsSync(path), `Use a new output file: ${path}`);
const frames = new Map(boundedFrames());
for (const bits of ["1".repeat(32), "0".repeat(32), `${"1".repeat(31)}0`, `0${"1".repeat(31)}`]) {
	frames.set(`T1B${bits}`, bits.includes("0") ? "more" : "settled");
}
const invalid = [
	"", "T2Rs1", "T1Rx1", "T1Rs2", "T1Rs1\n", "T1Fn0", "T1Fx0--", "T1Fe01-", "T1Fn0-1",
	"T1Fn110", "T1Fn002", "T1B", "T1B0x", "T1B11001x", `T1B${"1".repeat(33)}`,
];

async function capture(scenario, run) {
	const trace = [];
	await converse(scenario, run, (event) => trace.push(structuredClone(event)));
	return trace;
}

function compare(label, actual, expected) {
	for (let i = 0; i < Math.max(actual.length, expected.length); ++i) {
		try {
			assert.deepEqual(actual[i], expected[i]);
		} catch (error) {
			throw new Error(`${label}: first divergence at ${i} (${expected[i]?.type} vs ${actual[i]?.type})`, { cause: error });
		}
	}
}

function judge(name, trace) {
	const select = (type) => trace.filter((entry) => entry.type === type);
	const requests = select("request").map((entry) => entry.context.messages);
	const ids = (events) => events.map((event) => event.toolCallId);
	const results = (messages) => messages.filter((m) => m.role === "toolResult");
	assert.equal(trace[0].type, "agent_start");
	assert.equal(trace.at(-2).type, "agent_end");
	assert.deepEqual(trace.at(-2).messages, trace.at(-1).messages);
	assert.equal(select("turn_end").length, requests.length);
	for (const [index, event] of trace.entries()) {
		if (event.type === "finish") assert.equal(trace[index + 1].type, "turn_end");
		if (event.type === "prepareNextTurn") {
			const next = trace[index + 1].type === "steering" ? index + 2 : index + 1;
			assert.equal(trace[next].type, "turn_start");
		}
	}
	for (const messages of requests) assert.ok(!messages.some((m) => m.role === "note"));
	switch (name) {
		case "guarded": {
			assert.deepEqual(ids(select("tool_execution_start")), ["ok", "denied", "cut1", "cut2"]);
			assert.deepEqual(select("before").map((e) => e.toolCall.id), ["ok", "denied"]);
			assert.deepEqual(requests[0].flatMap((m) => m.toolsAdded ?? []).map((tool) => tool.name), ["read"]);
			const outputs = results(requests[2]);
			assert.deepEqual(ids(outputs), ["ok", "denied", "cut1", "cut2"]);
			assert.deepEqual(outputs.map((m) => m.isError), [false, true, true, true]);
			assert.equal(outputs[1].content[0].text, "not permitted");
			for (const m of outputs.slice(2)) assert.match(m.content[0].text, /output token limit/);
			break;
		}
		case "parallel":
			assert.deepEqual(ids(select("tool_execution_end")), ["fast", "slow"]);
			assert.deepEqual(ids(results(requests[1])), ["slow", "fast"]);
			assert.deepEqual(ids(select("turn_end")[0].toolResults), ["slow", "fast"]);
			break;
		case "five":
			assert.deepEqual(ids(results(requests[1])), ["file0", "file1", "file2", "file3", "denied"]);
			assert.equal(results(requests[1]).at(-1).content[0].text, "not permitted");
			break;
		case "combined": {
			assert.deepEqual(requests.slice(1).map((messages) => messages.at(-1).content), ["Retry", "Review", "Summarize"]);
			assert.deepEqual(ids(select("tool_execution_end")), ["denied", "fast", "slow", "cut1", "cut2", "override"]);
			const outputs = results(requests[3]);
			assert.deepEqual(ids(outputs), ["slow", "denied", "fast", "cut1", "cut2", "override"]);
			assert.deepEqual(outputs.map((m) => m.isError), [false, true, false, true, true, false]);
			assert.equal(outputs.at(-1).content[0].text, "redacted");
			assert.deepEqual(trace.at(-1).callerMessages.slice(3), trace.at(-1).messages);
			break;
		}
		case "wide-mixed":
		case "wide-settled": {
			const expected = Array.from({ length: 33 }, (_, index) => `file${index}`);
			assert.deepEqual(ids(select("tool_execution_end")), expected);
			assert.deepEqual(ids(results(trace.at(-1).messages)), expected);
			if (name === "wide-mixed") assert.deepEqual(ids(results(requests[1])), expected);
			break;
		}
		case "sequential-cancel":
			assert.deepEqual(results(requests[1]).map((m) => m.content[0].text), ["interrupted", "Operation aborted", "Operation aborted"]);
			assert.equal(select("before").length, 1);
			assert.equal(select("request")[1].options.signal.aborted, true);
			assert.equal(select("turn_end")[1].message.stopReason, "aborted");
			break;
		case "cancel":
			assert.deepEqual(ids(select("tool_execution_end")), ["cancel", "late"]);
			assert.ok(select("tool_execution_end").every((e) => e.isError));
			break;
		case "stream-cancel":
			assert.equal(select("turn_end")[0].message.stopReason, "aborted");
			assert.ok(select("message_update").some((event) => event.assistantMessageEvent.type === "text_delta"));
			assert.equal(select("tool_execution_start").length, 0);
			break;
		case "abort":
		case "error":
			assert.equal(select("tool_execution_start").length, 0);
			assert.equal(select("steering").length, 1);
			assert.equal(select("followup").length, 0);
			break;
		case "end":
			assert.deepEqual(trace.at(-1).steering, ["wait"]);
			assert.deepEqual(trace.at(-1).follow, ["later"]);
			assert.equal(select("steering").length, 1);
			assert.equal(select("followup").length, 0);
			break;
		case "continue":
			assert.deepEqual(requests[1], [...requests[0], select("turn_end")[0].message]);
			break;
		case "resume":
			assert.deepEqual(trace.at(-1).callerMessages.slice(3), trace.at(-1).messages);
			break;
		case "steering":
			assert.equal(requests[1].at(-1).content, "during batch");
			assert.equal(requests[2].at(-1).content, "during preparation");
			break;
		case "prepare": {
			const changed = requests[1].find((m) => m.toolsRemoved);
			assert.deepEqual(changed.toolsRemoved, [{ name: "read" }]);
			assert.equal(changed.toolsAdded[0].name, "inspect");
			assert.equal(requests[1].at(-1).content, "during preparation");
			assert.equal(select("request")[1].model.id, "b");
			assert.equal(select("request")[1].options.reasoning, undefined);
			break;
		}
		case "priority":
			assert.equal(requests[1].at(-1).content, "First");
			assert.equal(requests[2].at(-1).content, "Second");
			break;
	}
}

async function controls(decide, guarded) {
	for (const run of [runTypeScript, runBloodLoop.bind(null, decide)]) {
		await assert.rejects(run(undefined, { messages: [] }), /Cannot continue: no messages/);
		await assert.rejects(run(undefined, { messages: [guarded.steps[0]] }), /Cannot continue from message role: assistant/);
	}
	const captureFault = (frame, verdict) => runBloodLoop.bind(null, (input) => input === frame ? verdict : decide(input));
	const invalidReplies = ["dispatch\n", "unknown\n", "truncate\nextra", ""];
	for (const verdict of invalidReplies) {
		const handlers = [];
		await assert.rejects(converse(guarded, captureFault("T1Rl1", verdict), (event) => {
			if (event.type === "handler") handlers.push(event.id);
		}), /Invalid Blood verdict for T1Rl1/);
		assert.deepEqual(handlers, ["ok"]);
	}
	const expected = await capture(guarded, runTypeScript);
	const damaged = structuredClone(expected);
	const request = damaged.filter((e) => e.type === "request")[2];
	request.context.messages.at(-1).content[0].text = "lost error detail";
	assert.throws(() => compare("payload", damaged, expected), /first divergence.*request/);
	const faults = [
		["guarded", "T1Rt1", "finish"], ["guarded", "T1Rt1", "truncate"], ["guarded", "T1Rt1", "halt"],
		["abort", "T1Ra1", "dispatch"], ["mixed", "T1B01", "settled"], ["end", "T1Fe1--", "steering"],
		["guarded", "T1Fn10-", "followup"], ["priority", "T1Fc01-", "followup"], ["continue", "T1Fc000", "end"],
		["text", "T1Fn000", "next"], ["text", "T1Fn00-", "next"], ["follow", "T1Fc001", "end"],
	];
	for (const [name, frame, verdict] of faults) {
		const scenario = conversations.find((s) => s.name === name);
		await assert.rejects(capture(scenario, captureFault(frame, `${verdict}\n`)), { message: `Invalid Blood verdict for ${frame}: ${verdict}\n` });
	}
	console.log(`PASS controls: two invalid resumes, changed request text and ${faults.length + invalidReplies.length} incompatible verdicts`);
}

async function verify(engines) {
	const traces = {};
	let requests = 0;
	let records = 0;
	for (const scenario of conversations) {
		const expected = await capture(scenario, runTypeScript);
		judge(scenario.name, expected);
		const decisions = [];
		for (const [name, decide] of engines) {
			const observed = [];
			const actual = await capture(scenario, runBloodLoop.bind(null, (frame) => {
				const answer = decide(frame);
				observed.push({ frame, answer });
				return answer;
			}));
			compare(`${scenario.name}/${name}`, actual, expected);
			if (!decisions.length) decisions.push(...observed);
			else assert.deepEqual(observed, decisions, `${scenario.name}/${name}: policy calls`);
		}
		traces[scenario.name] = { decisions, trace: expected };
		requests += scenario.steps.length;
		records += expected.length;
		console.log(`PASS ${scenario.name}: ${scenario.steps.length} requests, ${expected.length} records, ${decisions.length} decisions`);
	}
	console.log(`PASS ${conversations.length} conversations, ${requests} requests, ${records} records per engine`);
	await controls(engines.get("js"), conversations.find((s) => s.name === "guarded"));
	return traces;
}

const root = mkdtempSync(join(tmpdir(), "turn-"));
try {
	const agentSource = readFileSync("packages/agent/src/agent-loop.ts", "utf8");
	const map = JSON.parse(readFileSync("packages/agent/dist/agent-loop.js.map", "utf8"));
	assert.ok(map.sourcesContent.includes(agentSource), "Stale agent build: run npm run build:bloodborne");
	const binary = join(root, "turn");
	invoke(compiler, ["build", source, "-o", binary], "", { timeout: 30000 });
	const js = invoke(compiler, ["emit-js", source], "", { maxBuffer: 262144 });
	const decide = Function(`return ${js}`)();
	const worker = buildWorker(root, compiler, source);
	await checkWorker(worker.binary, frames, invalid);
	const engines = new Map([
		["js", decide], ["fixed", precompute(decide)], ["small", precompute(decide, boundedFrames())], ["fold", folded(decide)],
		["seed", decideTurn],
		["vm", (frame) => invoke(compiler, ["run", source], frame, { env: {} })],
		["native", (frame) => invoke(binary, [], frame, { env: {} })],
	]);
	const identity = {
		...worker.identity,
		bloodc: digest(readFileSync(compiler)), policy: digest(readFileSync(source)), js: digest(js), native: digest(readFileSync(binary)),
		verifier: digest(readFileSync("scripts/verify-turn.mjs")),
		agentSource: digest(agentSource), agent: digest(readFileSync("packages/agent/dist/agent-loop.js")), faux: digest(readFileSync("packages/ai/dist/providers/faux.js")),
		fixtures: digest(readFileSync("scripts/dream/turn-fixtures.mjs")), controller: digest(readFileSync("scripts/dream/turn-loop.mjs")),
		tables: digest(readFileSync("scripts/dream/turn-policy.mjs")), benchmark: digest(readFileSync("scripts/dream/turn-benchmark.mjs")),
		table: digest(readFileSync(turnTable)), contract: digest(readFileSync("scripts/dream/turn-frames.mjs")),
		reader: digest(readFileSync("scripts/dream/turn-table.mjs")),
		generator: digest(readFileSync("scripts/build-turn-table.mjs")), built: digest(readFileSync("scripts/dream/turn-built.mjs")),
		workerBenchmark: digest(readFileSync("scripts/dream/turn-worker-benchmark.mjs")),
		runtime: digest(readFileSync("scripts/dream/runtime.mjs")),
	};
	console.log(process.version, identity);
	console.log("Comparing checked turn decisions. Pi owns streaming, tool dispatch and hooks in every variant.");
	for (const [name, engine] of engines) {
		for (const [frame, answer] of frames) assert.equal(engine(frame), `${answer}\n`, `${name}: ${frame}`);
		for (const frame of invalid) assert.throws(() => engine(frame), /assertion_failed|bounds_check|Unknown turn frame/);
	}
	console.log(`PASS JS, fixed, small, folded and built tables, VM, native: ${frames.size} decisions, ${invalid.length} invalid frames`);
	const fold = engines.get("fold");
	let reductions = 0;
	for (let width = 5; width <= 32; width++) {
		const patterns = new Set(["1".repeat(width), "0".repeat(width)]);
		for (let i = 0; i < width; i++) patterns.add(`${"1".repeat(i)}0${"1".repeat(width - 1 - i)}`);
		if (width <= 8) for (let n = 0; n < 2 ** width; n++) patterns.add(n.toString(2).padStart(width, "0"));
		for (const bits of patterns) {
			assert.equal(fold(`T1B${bits}`), decide(`T1B${bits}`), bits);
			assert.equal(engines.get("seed")(`T1B${bits}`), decide(`T1B${bits}`), bits);
			reductions++;
		}
	}
	console.log(`PASS ${reductions} folded batch patterns vs generated JS`);
	let traces;
	try {
		mock.method(Date, "now", () => 1000);
		mock.method(performance, "now", () => 1);
		traces = await verify(engines);
		await workerParity(worker.binary, traces, capture, compare);
	} finally {
		mock.restoreAll();
	}
	const traceData = JSON.stringify(traces);
	identity.trace = digest(traceData);
	assert.equal(identity.trace, "334362be79477c5bbf726e1edccfcceba57561567cf94157aa7e42cb623d8970", "Frozen conversation corpus changed");
	if (values.trace) writeFileSync(values.trace, traceData, { flag: "wx" });
	const output = values.benchmark ?? workerOutput ?? tableOutput;
	if (output) {
		const mode = workerOutput ? { kind: "worker", worker } : { kind: tableOutput ? "table" : "local" };
		await benchmark(root, js, decide, output, identity, traces, mode);
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}
