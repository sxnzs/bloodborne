// Run the live Bloodborne scheduler with a deterministic provider and a temporary repository.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@earendil-works/pi-ai";
import {
	createAgentSession, createCodemodeExtension, createGrepTool, DefaultResourceLoader,
	SessionManager, SettingsManager,
} from "@earendil-works/pi-coding-agent";

const { values: { wrappers, grep } } = parseArgs({ options: {
	wrappers: { type: "string" }, grep: { type: "boolean" },
} });
process.env.BLOODBORNE = "1";
const root = await mkdtemp(join(tmpdir(), "blood-scout-"));
const cwd = join(root, "project");
const agentDir = join(root, "profile");
const path = `src '"λ`;
const symbol = "loadProfile";
try {
	await mkdir(join(cwd, path, "tests"), { recursive: true });
	await mkdir(agentDir);
	process.env.PI_CODING_AGENT_DIR = agentDir;
	for (let i = 0; i < 40; i++) {
		await writeFile(join(cwd, path, `client-${i}.ts`), "const profile = await loadProfile(currentUserId);\n");
	}
	await writeFile(join(cwd, path, "profile.ts"), "export function loadProfile(id) {\n  return lookup(id);\n}\n");
	await writeFile(join(cwd, path, "tests", "profile.ts"), "assert(loadProfile(1));\n");
	await writeFile(join(cwd, path, "fallback.ts"), "// fallbackExtra is not a whole-word hit\n");
	// Path-sorted mocks used to fill the entire definitions sample before the implementation.
	for (let i = 0; i < 6; i++) {
		await writeFile(join(cwd, path, `a${i}.test.ts`), "function lookup() {\n  return 'mock';\n}\n");
	}
	await writeFile(join(cwd, path, "users.ts"), "export function lookup() {\n  return users;\n}\n");
	await writeFile(join(cwd, path, "many.txt"), "a.b a.b\n".repeat(10000) + "axb\n");
	await writeFile(join(cwd, path, "last.txt"), "a.b");
	await writeFile(join(cwd, path, "package.json"), '{"name":"fixture"}');
	await verify();
} finally {
	await rm(root, { recursive: true, force: true });
}

async function verify() {
	const calls = [];
	let grepOutput;
	let block = false;
	const settingsManager = SettingsManager.inMemory();
	const resourceLoader = new DefaultResourceLoader({
		cwd, agentDir, settingsManager, noExtensions: true, noSkills: true, noThemes: true,
		noPromptTemplates: true, noContextFiles: true,
		additionalExtensionPaths: wrappers ? [resolve(wrappers)] : [],
		extensionFactories: [createCodemodeExtension(), (pi) => {
			pi.on("tool_result", (event) => {
				if (event.toolName === "bgrep") grepOutput = event.structuredContent?.output ?? event.content[0].text;
			});
			pi.on("tool_call", (event) => {
				calls.push(event.toolName);
				if (block && event.toolName === "bgrep") return { block: true, reason: "scout denied" };
			});
		}],
	});
	await resourceLoader.reload();
	assert.deepEqual(resourceLoader.getExtensions().errors, []);
	const sessionManager = SessionManager.inMemory(cwd);
	sessionManager.appendMessage(fauxAssistantMessage([], { stopReason: "toolUse" }));
	const { session } = await createAgentSession({ cwd, resourceLoader, settingsManager, sessionManager, tools: ["+blood"] });
	try {
		await session.bindExtensions({});
		const { agent } = session;
		const faux = createFauxCore({ api: "faux", models: [{ id: "local" }] });
		agent.state.model = faux.getModel();
		agent.streamFunction = faux.streamSimple.bind(faux);
		const nested = (...tools) => tools;
		async function run(args, expected, error = false, name = "blood_scout") {
			const call = fauxToolCall(name, args);
			const requests = [];
			faux.setResponses([call, "done"].map((reply) => (context) => {
				requests.push(getCurrentTools(context.messages).map((tool) => tool.name));
				return fauxAssistantMessage(reply, { stopReason: reply === call ? "toolUse" : "stop" });
			}));
			calls.length = 0;
			grepOutput = undefined;
			const start = agent.state.messages.length;
			await agent.prompt("Trace the identifier");
			assert.equal(requests.length, 2);
			for (const tools of requests) {
				assert(tools.includes("blood_scout") && tools.includes("blood"));
				for (const tool of ["bgrep", "bfd", "bdu", "bjq", "bawk"]) {
					assert.equal(tools.includes(tool), process.env.BLOODBORNE_COMPACT !== "1", tool);
				}
			}
			const results = agent.state.messages.slice(start).filter((message) => message.role === "toolResult");
			assert.equal(results.length, 1);
			const text = results[0].content[0].text;
			assert.equal(results[0].isError, error, text);
			assert.deepEqual(calls, expected, text);
			return text;
		}
		const result = await run({ symbol, path }, ["blood_scout", ...nested("bgrep", "bgrep", "bgrep")]);
		assert.match(result, /Possible definitions:[\s\S]*profile.ts:1:export function loadProfile[\s\S]*return lookup/);
		assert.match(result, /client-0.ts:1:.*loadProfile/);
		assert.match(result, /\[sample clipped; 41 lines returned by tool\][\s\S]*Test paths:[\s\S]*tests\/profile.ts:1:/);
		assert(Buffer.byteLength(result) < 1400);
		console.log(`PASS scout: definition, body, callers, tests in one ${Buffer.byteLength(result)}-byte result`);
		if (grep) {
			const raw = await createGrepTool(cwd).execute("baseline", { pattern: `\\b${symbol}\\b`, path });
			const text = raw.content[0].text;
			assert.match(text, /export function loadProfile/);
			assert(Buffer.byteLength(result) * 2 < Buffer.byteLength(text));
			console.log(`PASS Pi grep comparison: ${Buffer.byteLength(text)} bytes for 42 ungrouped hits`);
		}
		const shadowed = await run({ symbol: "lookup", path }, ["blood_scout", ...nested("bgrep", "bgrep", "bgrep")]);
		assert.match(shadowed, /Possible definitions:\n.*users.ts:1:export function lookup[\s\S]*return users;/);
		assert.match(shadowed, /Test paths:\n.*a0\.test\.ts:1:function lookup/);
		console.log("PASS production definition survives earlier test doubles");
		const fallback = await run({ symbol: "fallback", path }, ["blood_scout", ...nested("bgrep", "bgrep", "bfd")]);
		assert.match(fallback, /No whole-word hits\.\nFilename matches:\n.*fallback\.ts/);
		assert.equal(await run({ symbol: "missing", path }, ["blood_scout", ...nested("bgrep", "bgrep", "bfd")]), "No whole-word hits.\n");
		const description = agent.state.tools.find((t) => t.name === "blood").description;
		assert.match(description, /line_count/);
		for (const helper of ["matches(text,pattern)", "fields(text,program)", "json(text,filter)"]) {
			assert.equal(description.includes(helper), !wrappers);
		}
		for (const helper of ["json_file", "fields_file", "disk_summary"]) assert(description.includes(helper));
		const allow = ["bjq", "bfd", "bgrep", "bawk", "bdu"];
		const survey = `fn main() needs { Tools, Output } {
			let dir = ${JSON.stringify(path)}
			print(json_file(${JSON.stringify(join(path, "package.json"))}, ".name"))
			println(line_count(files("[.]txt$", dir)))
			println(count_literal("a.b", dir))
			print(fields_file(${JSON.stringify(join(path, "many.txt"))}, "END { print NR }"))
			print(disk_summary(dir))
		}`;
		const report = await run({ source: survey, allow }, ["blood", ...nested(...allow)], false, "blood");
		const [name, files, matches, records, summary] = report.trimEnd().split("\n");
		assert.deepEqual([name, files, matches, records], ["fixture", "2", "10001", "10001"]);
		const disk = JSON.parse(summary);
		assert(disk.apparent_bytes > 65536);
		assert.equal(disk.error_count, 0);
		assert.deepEqual(disk.entries, []);
		assert(Buffer.byteLength(report) < 512);
		const denied = await run({ source: survey, allow: allow.slice(0, -1) }, ["blood"], true, "blood");
		assert.match(denied, /capability denied: bdu/);
		console.log(`PASS all five native tools without stdin: ${Buffer.byteLength(report)} bytes, missing capability stops before dispatch`);
		const count = `fn main() needs { Tools, Output } { println(line_count(search("loadProfile",${JSON.stringify(path)}))) }`;
		assert.equal(await run({ source: count, allow: ["bgrep"] }, ["blood", ...nested("bgrep")], false, "blood"), "42\n");
		console.log("PASS in-VM count, one bgrep and no downstream tools");
		// Materializing the same matches must fail rather than silently counting a truncated response.
		const broad = `fn main() needs { Tools, Output } { print(line_count(search("a[.]b",${JSON.stringify(path)}))) }`;
		const overflow = await run({ source: broad, allow: ["bgrep"] }, ["blood", ...nested("bgrep")], true, "blood");
		assert.match(overflow, /Truncated output: bgrep|tool_output_too_large/);
		const example = description.split("\n").find((line) => line.startsWith("fn main()"));
		assert.match(example, /count_literal/);
		for (const [needle, expected] of [["a.b", 10001], ["not-found", 0]]) {
			const source = example.replace('"text"', JSON.stringify(needle)).replace('"path"', JSON.stringify(path));
			assert.equal(await run({ source, allow: ["bgrep"] }, ["blood", ...nested("bgrep")], false, "blood"), `${expected}\n`);
			if (expected) {
				assert.deepEqual(grepOutput.trim().split("\n").sort(), ["1", "10000"]);
				console.log(`PASS 10,001 matching lines in ${Buffer.byteLength(grepOutput)} bytes from bgrep`);
			}
		}
		console.log("PASS literal line counts beyond the VM text limit, repeated hits, final line and no matches");
		await run({ symbol: "bad.*", path }, [], true);
		await run({ source: count, allow: ["unknown"] }, [], true, "blood");
		block = true;
		assert.match(await run({ symbol, path }, ["blood_scout", "bgrep", "bgrep"], true), /scout denied/);
		console.log("PASS filename fallback, empty result, invalid identifier and nested denial");
		if (wrappers) {
			const source = 'fn main() needs { Tools, Output } { print(matches("abc", "a")) }';
			assert.match(await run({ source, allow: ["bgrep"] }, ["blood"], true, "blood"), /does not accept stdin/);
			console.log("PASS unsupported stdin rejected before dispatch");
		}
	} finally {
		session.dispose();
	}
}
