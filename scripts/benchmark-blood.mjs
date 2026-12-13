import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
	createAgentSession,
	createCodemodeExtension,
	DefaultResourceLoader,
	estimateTokens,
	getAgentDir,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";

const dir = "packages/coding-agent/src/extensions/codemode";
const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(
	(entry) => entry.isFile() && entry.name.endsWith(".ts"),
);
const file = `${dir}/tool.ts`;
const declarations = (await readFile(file, "utf8")).split("\n").filter((line) => line.startsWith("export ")).length;
assert(files.length > 0 && declarations > 0, "Run from the Bloodborne checkout");

const tasks = [
	{
		name: "arithmetic",
		expected: "42",
		tools: [],
		source: "fn main() needs { Output } { print(6 * 7) }",
		code: "return 6 * 7",
	},
	{
		name: "json",
		expected: "42",
		tools: ["bjq"],
		source: String.raw`fn main() needs { Tools, Output } { print(json("{\"n\":42}",".n")) }`,
		code: `return (await tools.bjq({args:["-r",".n"],stdin:'{"n":42}'})).output`,
		alternative: `return JSON.parse('{"n":42}').n`,
	},
	{
		name: "no match",
		expected: "",
		tools: ["bgrep"],
		source: 'fn main() needs { Tools, Output } { print(matches("abc","absent")) }',
		code: 'return (await tools.bgrep({args:["--","absent"],stdin:"abc"})).output',
		alternative: 'return "abc".match(/absent/)?.[0] ?? ""',
	},
	{
		name: "TS files",
		expected: String(files.length),
		tools: ["bfd", "bawk"],
		source: `fn main() needs { Tools, Output } { print(fields(files("[.]ts$","${dir}"),"END {print NR}")) }`,
		first: `tools.bfd({args:["-t","f","--","[.]ts$","${dir}"]})`,
	},
	{
		name: "export lines",
		expected: String(declarations),
		tools: ["bgrep", "bawk"],
		source: `fn main() needs { Tools, Output } { print(fields(search("^export ","${file}"),"END {print NR}")) }`,
		first: `tools.bgrep({args:["-n","--","^export ","${file}"]})`,
	},
];

process.env.BLOODBORNE = "1";
const cwd = process.cwd();
const settingsManager = SettingsManager.create(cwd);
const calls = [];
const commands = [];
const resourceLoader = new DefaultResourceLoader({
	cwd,
	agentDir: getAgentDir(),
	settingsManager,
	extensionFactories: [
		createCodemodeExtension(),
		(pi) => {
			pi.on("tool_call", (event) => {
				calls.push(event.toolName);
				if (event.toolName === "bash") commands.push(event.input.command);
			});
		},
	],
});
await resourceLoader.reload();
const sessionManager = SessionManager.inMemory(cwd);
sessionManager.appendMessage(fauxAssistantMessage([], { stopReason: "toolUse" }));
const { session } = await createAgentSession({ cwd, settingsManager, resourceLoader, sessionManager });
const rounds = 12;
try {
	await session.bindExtensions({});
	session.setActiveToolsByName(["blood", "codemode", "bash"]);
	console.log(`Node ${process.version} ${process.platform}/${process.arch}, ${rounds} measured runs per row`);
	console.log("task\tvariant\tpassed\tmedian_ms\tp90_ms\test_call_tokens\test_result_tokens");
	for (const task of tasks) {
		await benchmark(task);
	}
} finally {
	session.dispose();
}

async function benchmark(task) {
	const code = task.code ?? `return (await tools.bawk({args:["END {print NR}"],stdin:(await ${task.first}).output})).output`;
	const variants = [
		{ label: "Blood", name: "blood", args: { source: task.source, allow: task.tools }, tools: task.tools },
		{ label: "Code Mode", name: "codemode", args: { code }, tools: task.tools },
	];
	if (task.first || task.alternative) {
		variants.push({
			label: "JS inline",
			name: "codemode",
			args: { code: task.alternative ?? `return (await ${task.first}).output.split("\\n").filter(Boolean).length` },
			tools: task.tools.slice(0, -1),
		});
	}

	const samples = variants.map(() => []);
	// Exclude one warmup per variant, then balance first position across rounds.
	for (let round = -1; round < rounds; round++) {
		const traces = [];
		for (let offset = 0; offset < variants.length; offset++) {
			const index = (Math.max(round, 0) + offset) % variants.length;
			const sample = await measure(variants[index], task.expected);
			traces[index] = commands.slice();
			if (round >= 0) samples[index].push(sample);
		}
		assert.deepEqual(traces[0], traces[1], `${task.name}: different CLI commands`);
	}
	for (const [index, runs] of samples.entries()) {
		const times = runs.map((run) => run.ms).sort((a, b) => a - b);
		const median = (times[rounds / 2 - 1] + times[rounds / 2]) / 2;
		const p90 = times[Math.ceil(rounds * 0.9) - 1];
		const resultTokens = runs.reduce((sum, run) => sum + run.resultTokens, 0) / rounds;
		console.log(
			[task.name, variants[index].label, runs.length, median.toFixed(2), p90.toFixed(2),
				runs[0].callTokens, resultTokens.toFixed(1)].join("\t"),
		);
	}
}

async function measure({ name, args, tools }, expected) {
	const { agent } = session;
	const call = fauxToolCall(name, args);
	const assistantMessage = fauxAssistantMessage(call, { stopReason: "toolUse" });
	calls.length = 0;
	commands.length = 0;
	const start = performance.now();
	const { result, isError } = await runToolCall(call, {
		context: agent.state,
		tools: agent.state.tools,
		assistantMessage,
		beforeToolCall: agent.beforeToolCall,
		afterToolCall: agent.afterToolCall,
		signal: AbortSignal.timeout(15000),
	});
	const ms = performance.now() - start;
	const text = result.content.map((block) => block.text).join("");
	assert.equal(isError, false, `${name}: ${text}`);
	assert.deepEqual(calls, [name, ...tools.flatMap((tool) => [tool, "bash"])]);
	const answer = name === "codemode" ? text.replace(/^Script completed\nWall time [\d.]+ seconds\nOutput:\n/, "") : text;
	assert.equal(answer.trimEnd(), expected, `${name}: ${text}`);
	return {
		ms,
		callTokens: estimateTokens(assistantMessage),
		resultTokens: estimateTokens({ role: "toolResult", content: result.content }),
	};
}
