// Offline only. Compile the checked-in policy, never a provider response.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runAgentLoop, runToolCall } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { obj } from "@earendil-works/pi-schema";
import { digest, invoke } from "./dream/runtime.mjs";

const compiler = resolve("compiler/target/release/bloodc");
const source = resolve("packages/agent/blood/turn.blood");
const reasons = { stop: "s", toolUse: "t", length: "l", aborted: "a", error: "e", pending: "p", deferred: "d" };
const frames = new Map();
for (const tag of Object.values(reasons)) {
	for (const calls of [0, 1]) {
		frames.set(`T1R${tag}${calls}`, "ae".includes(tag) ? "halt" : !calls ? "finish" : tag === "l" ? "truncate" : "dispatch");
	}
}
for (const more of [0, 1]) {
	frames.set(`T1Fe${more}--`, "end");
	for (const hook of ["c", "n"]) {
		const prefix = `T1F${hook}${more}`;
		frames.set(`${prefix}--`, "steering");
		frames.set(`${prefix}1-`, "next");
		frames.set(`${prefix}0-`, more ? "next" : "followup");
		if (!more) {
			frames.set(`${prefix}01`, "next");
			frames.set(`${prefix}00`, hook === "c" ? "next" : "end");
		}
	}
}
for (const bits of ["0", "1", "00", "01", "10", "11", "1".repeat(32), "0".repeat(32)]) {
	frames.set(`T1B${bits}`, bits.includes("0") ? "more" : "settled");
}
const invalid = ["", "T2Rs1", "T1Rx1", "T1Rs2", "T1Rs1\n", "T1Fn0", "T1Fx0--", "T1Fe01-", "T1Fn0-1", "T1Fn110", "T1Fn002", "T1B", "T1B0x", `T1B${"1".repeat(33)}`];
function check(decide, frame) {
	const answer = decide(frame);
	assert.ok(frames.has(frame));
	assert.equal(answer, `${frames.get(frame)}\n`, frame);
	return answer.trimEnd();
}

async function replay(decide, scenario) {
	const events = [];
	const calls = (ids, stopReason) => fauxAssistantMessage(ids.map((id) => fauxToolCall("read", {}, { id })), { stopReason });
	const replies = [
		calls(["ok", "denied"], scenario.reason ?? "toolUse"),
		calls(["cut1", "cut2"], "length"),
		fauxAssistantMessage("complete"),
		fauxAssistantMessage("final"),
	];
	let turn = 0;
	const tools = [{
		name: "read", description: "Read fixture", parameters: obj({}),
		async execute(id) {
			events.push(`execute:${id}`);
			assert.equal(id, "ok");
			return { content: [{ type: "text", text: "fixture" }], terminate: scenario.terminate === "all" };
		},
	}];
	const config = {
		model: { provider: "faux" }, convertToLlm: (messages) => messages, toolExecution: "sequential",
		beforeToolCall({ toolCall }) {
			events.push(`guard:${toolCall.id}`);
			if (toolCall.id === "denied") return { block: true, reason: "denied", terminate: !!scenario.terminate };
		},
		finishTurn() {
			events.push("finish");
			if (scenario.end) return { action: "end" };
			if (scenario.continue && turn === 3) return { action: "continue" };
		},
		getSteeringMessages() {
			events.push("steering");
			return scenario.steer && turn === 1 ? [user("steer")] : [];
		},
		getFollowUpMessages() {
			events.push("followup");
			return scenario.follow && turn === 3 ? [user("follow")] : [];
		},
	};
	function user(content) { return { role: "user", content, timestamp: 1 }; }
	function request(messages) {
		events.push(["request", ...messages.filter((m) => m.role !== "system").map((m) =>
			m.role === "toolResult" ? [m.toolCallId, m.isError] : m.role === "assistant" ? m.stopReason : m.content)]);
		assert.ok(turn < replies.length);
		return replies[turn++];
	}
	const messages = [user("start")];
	if (!decide) {
		await runAgentLoop(messages, { messages: [], tools }, config, (event) => {
			if (event.type === "tool_execution_start") events.push(`start:${event.toolCallId}`);
			if (event.type === "tool_execution_end") events.push(`result:${event.toolCallId}:${event.isError}`);
			if (event.type === "turn_end" || event.type === "agent_end") events.push(event.type);
		}, undefined, (_, context) => {
			const message = request(context.messages);
			const stream = createAssistantMessageEventStream();
			const reason = message.stopReason;
			stream.push(["aborted", "error"].includes(reason) ? { type: "error", reason, error: message } : { type: "done", reason, message });
			return stream;
		});
		return events;
	}
	let pending = config.getSteeringMessages();
	for (;;) {
		if (turn && !pending.length) pending = config.getSteeringMessages();
		messages.push(...pending);
		const message = request(messages);
		messages.push(message);
		const batch = message.content.filter((block) => block.type === "toolCall");
		const action = check(decide, `T1R${reasons[message.stopReason]}${Number(batch.length > 0)}`);
		let more = false;
		if (action === "dispatch" || action === "truncate") {
			let flags = "";
			for (const call of batch) {
				events.push(`start:${call.id}`);
				const outcome = action === "truncate" ? { isError: true } : await runToolCall(call, {
					context: { messages, tools }, tools, assistantMessage: message, beforeToolCall: config.beforeToolCall,
				});
				events.push(`result:${call.id}:${outcome.isError}`);
				messages.push({ role: "toolResult", toolCallId: call.id, isError: outcome.isError });
				flags += outcome.result?.terminate ? "1" : "0";
			}
			more = check(decide, `T1B${flags}`) === "more";
		}
		const hook = config.finishTurn()?.action?.[0] ?? "n";
		events.push("turn_end");
		if (action === "halt") break;
		const prefix = `T1F${hook}${Number(more)}`;
		let next = check(decide, `${prefix}--`);
		if (next === "steering") {
			pending = config.getSteeringMessages();
			next = check(decide, `${prefix}${Number(pending.length > 0)}-`);
		}
		if (next === "followup") {
			pending = config.getFollowUpMessages();
			next = check(decide, `${prefix}0${Number(pending.length > 0)}`);
		}
		if (next === "end") break;
		assert.equal(next, "next");
	}
	events.push("agent_end");
	return events;
}

const root = mkdtempSync(join(tmpdir(), "turn-"));
try {
	const binary = join(root, "turn");
	invoke(compiler, ["build", source, "-o", binary], "", { timeout: 30000 });
	const js = invoke(compiler, ["emit-js", source], "", { maxBuffer: 262144 });
	const decide = Function(`return ${js}`)();
	console.log(process.version, "bloodc", digest(readFileSync(compiler)), "policy", digest(readFileSync(source)));
	for (const engine of [decide, (frame) => invoke(compiler, ["run", source], frame), (frame) => invoke(binary, [], frame)]) {
		for (const frame of frames.keys()) check(engine, frame);
		for (const frame of invalid) assert.throws(() => engine(frame));
	}
	assert.throws(() => check(() => "dispatch\n", "T1Rl1"), /T1Rl1/);
	console.log(`PASS JS, VM, native: ${frames.size} decisions, ${invalid.length} invalid frames, mutated verdict caught`);
	for (const scenario of [{}, { reason: "aborted" }, { reason: "error" }, { end: true }, { steer: true }, { continue: true }, { follow: true, continue: true }, { terminate: "mixed" }, { terminate: "all" }]) {
		const expected = await replay(undefined, scenario);
		const actual = await replay(decide, scenario);
		assert.deepEqual(actual, expected);
		console.log("PASS", JSON.stringify(scenario), JSON.stringify(actual));
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}
