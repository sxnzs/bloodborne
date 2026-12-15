// Offline test of a packaged plugin loaded through Pi's normal package discovery.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
	createAgentSession, createCodemodeExtension, DefaultResourceLoader, SessionManager, SettingsManager,
} from "@earendil-works/pi-coding-agent";

if (process.argv.length !== 3) throw new Error("Usage: node scripts/verify-pi-blood.mjs PACKAGE_DIRECTORY");
const root = await mkdtemp(join(tmpdir(), "pi-blood-test-"));
const agentDir = join(root, "agent");
const cwd = join(root, "fixture");
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
delete process.env.BLOODBORNE_BLOODC;
delete process.env.BLOODBORNE;
try {
	await mkdir(agentDir);
	await mkdir(cwd);
	await writeFile(join(cwd, "sample.ts"), "export function testSum() { return 42; }\n");
	await writeFile(join(cwd, "many.txt"), "hit\n".repeat(10001));
	await writeFile(join(agentDir, "settings.json"), JSON.stringify({
		packages: [resolve(process.argv[2])], defaultTools: ["+codemode"],
	}));
	await verify();
} finally {
	await rm(root, { recursive: true, force: true });
}

async function verify() {
	const calls = [];
	let block = false;
	const settingsManager = SettingsManager.create(cwd, agentDir);
	const resourceLoader = new DefaultResourceLoader({
		cwd, agentDir, settingsManager, noContextFiles: true,
		extensionFactories: [createCodemodeExtension(), (pi) => {
			pi.on("tool_call", (event) => {
				calls.push(event.toolName);
				if (block && event.toolName === "bgrep") return { block: true, reason: "test denial" };
			});
		}],
	});
	await resourceLoader.reload();
	const { extensions, errors } = resourceLoader.getExtensions();
	assert.deepEqual(errors, []);
	assert.equal(extensions.filter((ext) => ext.commands.has("blood-status")).length, 1);
	const sessionManager = SessionManager.inMemory(cwd);
	sessionManager.appendMessage(fauxAssistantMessage([], { stopReason: "toolUse" }));
	const { session } = await createAgentSession({ cwd, agentDir, settingsManager, resourceLoader, sessionManager });
	try {
		await session.bindExtensions({});
		const names = ["bgrep", "bfd", "bdu", "bjq", "bawk"];
		for (const name of [...names, "blood", "blood_scout", "codemode", "read", "bash", "edit", "write"]) {
			assert(session.getActiveToolNames().includes(name), `missing ${name}`);
		}
		async function run(name, args, expected, error = false) {
			const { agent } = session;
			const call = fauxToolCall(name, args);
			calls.length = 0;
			const { result, isError } = await runToolCall(call, {
				context: agent.state, tools: agent.state.tools, assistantMessage: fauxAssistantMessage(call, { stopReason: "toolUse" }),
				beforeToolCall: agent.beforeToolCall, afterToolCall: agent.afterToolCall, signal: AbortSignal.timeout(15000),
			});
			const text = result.content.map((item) => item.text).join("");
			assert.equal(isError, error, text);
			assert.match(text, expected);
			assert(!calls.includes("bash"), "unexpected shell dispatch");
		}
		await run("codemode", { code: `
			const [grep, files, disk, json, sum] = await Promise.all([
				tools.bgrep({ args: ["testSum", "sample.ts"] }),
				tools.bfd({ args: ["-e", "ts", ".", "."] }),
				tools.bdu({ args: ["--json", "."] }),
				tools.bjq({ args: [".answer"], stdin: '{"answer":42}' }),
				tools.bawk({ args: ["{s+=$1} END {print s}"], stdin: "20\\n22" }),
			]);
			if (![grep, files, disk, json, sum].every(r => !r.exit_code && !r.truncated)) throw Error("CLI failure");
			if (!grep.output.includes("testSum") || !files.output.includes("sample.ts") || !JSON.parse(disk.output).total_bytes ||
				json.output.trim() !== "42" || sum.output.trim() !== "42") throw Error("bad output");
			return "five passed";` }, /five passed/);
		assert.deepEqual(calls.sort(), ["codemode", ...names].sort());
		await run("codemode", { code: `
			const ns = await describeNamespace("blood_cli");
			if (ns.tools.length !== 5) throw Error("missing namespace tools");
			const result = await tools.bgrep({ args: ["absent"], stdin: "one line" });
			if (result.exit_code !== 1 || result.output !== "" || result.truncated) throw Error("bad no-match result");
			return "empty search passed";` }, /empty search passed/);
		console.log("PASS five native tools through Code Mode, namespace discovery and empty search, no Bash");
		const count = { source: 'fn main() needs { Tools, Output } { println(count_literal("hit", "many.txt")) }', allow: ["bgrep"] };
		await run("codemode", { code: `return await tools.blood(${JSON.stringify(count)})` }, /10001/);
		assert.deepEqual(calls, ["codemode", "blood", "bgrep"]);
		await run("codemode", { code: 'return await tools.blood_scout({ symbol: "testSum", path: "." })' }, /Possible definitions:[\s\S]*sample.ts:1:export function testSum/);
		await run("blood", { source: 'fn main() needs { Tools, Output } { print(fields(matches("a 42", "a"), "{print $2}")) }', allow: ["bgrep", "bawk"] }, /^42\n$/);
		assert.deepEqual(calls, ["blood", "bgrep", "bawk"]);
		console.log("PASS packaged VM, Scout, count and native stdin pipeline");
		await run("blood", { ...count, allow: [] }, /capability denied/, true);
		assert.deepEqual(calls, ["blood"]);
		await run("blood", { source: 'fn main() needs { Tools, Output } { print(search("hit", "many.txt")) }', allow: ["bgrep"] }, /Truncated output/, true);
		await run("bfd", { args: ["-Hx", "echo"] }, /execution is disabled/, true);
		await run("bfd", { args: ["--exec-batch", "echo"] }, /execution is disabled/, true);
		await run("bfd", { args: ["--", "-x"] }, /\(no output\)/);
		await run("bjq", { args: ["--self-update", "--check"] }, /Self-update is disabled/, true);
		await run("bdu", { args: ["--export-json", "result.json"] }, /export is disabled/, true);
		await run("bgrep", { args: ["--", "--self-update", "sample.ts"] }, /No matches/);
		await run("bawk", { args: ['BEGIN {system("true")}'] }, /safe|disabled|not allowed/i, true);
		block = true;
		await run("codemode", { code: `return await tools.blood(${JSON.stringify(count)})` }, /test denial/, true);
		assert.deepEqual(calls, ["codemode", "blood", "bgrep"]);
		console.log("PASS VM allowlist, truncation, native guards and nested permission denial");
	} finally {
		session.dispose();
	}
}
