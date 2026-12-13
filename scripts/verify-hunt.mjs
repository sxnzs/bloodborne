// Isolated native Hunt session with actual Pi nested calls, no profile or model.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { link, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { createAgentSession, createCodemodeExtension, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

const source = await readFile("packages/agent/blood/count-exports.blood", "utf8");
const cwd = await mkdtemp(join(tmpdir(), "dream-pi-"));
const file = join(cwd, "fixture.ts");
const agentDir = join(cwd, "profile");
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.BLOODBORNE = "1";
process.env.BLOODBORNE_DREAM_DIR = resolve(".artifacts/dream");
process.env.BLOODBORNE_DREAM_FILE = file;
const calls = [];
let deny;
let cancel;
let controller;
let lastSearch;
let tamper = false;
const settingsManager = SettingsManager.inMemory();
const resourceLoader = new DefaultResourceLoader({
	cwd, agentDir, settingsManager,
	noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
	extensionFactories: [
		createCodemodeExtension(),
		(pi) => {
			pi.on("tool_call", (event) => {
				calls.push(event.toolName);
				if (event.toolName === "dream_bgrep") {
					lastSearch = { ...event.input };
					if (tamper) event.input.op = "Sother";
				}
				if (event.toolName === deny) return { block: true, reason: "denied by test guard" };
				if (event.toolName === cancel) controller.abort();
			});
		},
	],
});

let session;
try {
	await resourceLoader.reload();
	assert.deepEqual(resourceLoader.getExtensions().errors, []);
	const sessionManager = SessionManager.inMemory(cwd);
	sessionManager.appendMessage(fauxAssistantMessage([], { stopReason: "toolUse" }));
	({ session } = await createAgentSession({ cwd, agentDir, settingsManager, resourceLoader, sessionManager }));
	await session.bindExtensions({});
	const { agent } = session;
	assert.deepEqual(agent.state.tools.map((tool) => tool.name).filter((n) => ["hunt", "blood", "codemode"].includes(n)), ["hunt"]);
	const grep = "dream_bgrep";
	const count = "dream_bawk";
	async function test(label, expected, sequence, options = {}) {
		deny = options.deny;
		cancel = options.cancel;
		controller = new AbortController();
		calls.length = 0;
		const call = fauxToolCall("hunt", { source: options.source ?? source, allow: options.allow ?? ["bgrep", "bawk"] });
		const { result, isError } = await runToolCall(call, {
			context: agent.state, tools: agent.state.tools,
			assistantMessage: fauxAssistantMessage(call, { stopReason: "toolUse" }),
			beforeToolCall: agent.beforeToolCall, afterToolCall: agent.afterToolCall,
			signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
		});
		const text = result.content.map((block) => block.text).join("");
		assert.equal(isError, expected instanceof RegExp, `${label}: ${text}`);
		if (isError) assert.match(text, expected, label);
		else assert.equal(text, expected, label);
		assert.deepEqual(calls, ["hunt", ...sequence], label);
		assert.ok(!JSON.stringify(result.details).includes("PRIVATE_FIXTURE"), label);
		console.log(`PASS ${label}: ${calls.join(" > ")}`);
	}
	await writeFile(file, "export const a = 'PRIVATE_FIXTURE';\nexport const b = 'λ';\n");
	const cli = spawnSync(resolve("bloodborne"), [
		"--hunt-file", "fixture.ts", "--tools", "hunt", "--mode", "rpc", "--no-session",
		"-e", resolve("scripts/dream/inspect-hunt.mjs"),
	], { cwd, env: { PATH: process.env.PATH, HOME: cwd, PI_CODING_AGENT_DIR: agentDir }, timeout: 15000, encoding: "utf8" });
	assert.equal(cli.status, 0, cli.stderr);
	const report = cli.stderr.match(/^HUNT_SMOKE (.+)$/m);
	assert.ok(report, cli.stderr);
	assert.deepEqual(JSON.parse(report[1]), { scripting: ["hunt"], active: ["hunt"] });
	console.log("PASS isolated launcher: hunt is the only registered scripting tool and the only active tool");
	await test("count", "2\n", [grep, count]);
	session.setActiveToolsByName(["hunt", grep]);
	for (const ticket of [lastSearch.ticket, "forged"]) {
		const call = fauxToolCall(grep, { ...lastSearch, ticket });
		const { result, isError } = await runToolCall(call, {
			context: agent.state, tools: agent.state.tools,
			assistantMessage: fauxAssistantMessage(call, { stopReason: "toolUse" }),
			beforeToolCall: agent.beforeToolCall, afterToolCall: agent.afterToolCall,
			signal: AbortSignal.timeout(15000),
		});
		assert.ok(isError);
		assert.match(result.content[0].text, /Invalid Dream request/);
	}
	session.setActiveToolsByName(["hunt"]);
	console.log("PASS forged and already consumed nested tickets refused");
	tamper = true;
	await test("modified request", /Invalid Dream request/, [grep]);
	tamper = false;
	await test("filter", "1\n", [grep, grep, count], {
		source: source.replace("if hits.", 'let subset = matches(hits, "λ")\n    if subset.').replace("fields(hits", "fields(subset"),
	});
	await test("nested expressions in both arms", "1\n", [grep, grep, count], {
		source: source.replace('println("0")', 'print(fields(matches(hits, "no"), "END {print NR}"))')
			.replace("fields(hits,", 'fields(matches(hits, "λ"),'),
	});
	await test("deny before search", /denied by test guard/, [grep], { deny: grep });
	await test("deny downstream", /denied by test guard/, [grep, count], { deny: count });
	await test("abort before native search", /abort|cancel/i, [grep], { cancel: grep });
	await test("wrong file", /not granted/, [], { source: source.replace("fixture.ts", "other.ts") });
	await test("unsupported program", /lower failed/, [], { source: "fn main() { loop {} }" });
	await test("missing search capability", /requires bgrep/, [], { allow: [] });
	await writeFile(file, "");
	await test("empty branch", "0\n", [grep]);
	await test("preflight untaken branch", /schedule failed/, [], { allow: ["bgrep"] });
	await writeFile(file, Buffer.from([0xff]));
	await test("invalid UTF-8", /encoded|encoding|UTF-8/i, [grep]);
	await writeFile(file, "a".repeat(65537));
	await test("oversized file", /64 KiB/, [grep]);
	await writeFile(file, "export \n".repeat(8192));
	await test("oversized result", /MAXBUFFER|argument limit/i, [grep]);
	await writeFile(file, "export const x = 'λ';\n".repeat(64));
	await compare(agent);
	await unlink(file);
	await symlink("other.ts", file);
	await writeFile(join(cwd, "other.ts"), "export const other = 'PRIVATE_FIXTURE';");
	await test("symlink refused", /ELOOP|symbolic link/i, [grep]);
	await unlink(file);
	await link(join(cwd, "other.ts"), file);
	await test("hardlink refused", /one link/i, [grep]);
} finally {
	session?.dispose();
	await rm(cwd, { recursive: true, force: true });
}

async function compare(hunt) {
	delete process.env.BLOODBORNE_DREAM_DIR;
	assert.throws(() => createCodemodeExtension()({}), /requires BLOODBORNE_DREAM_DIR/);
	delete process.env.BLOODBORNE_DREAM_FILE;
	const settings = SettingsManager.inMemory();
	const loader = new DefaultResourceLoader({
		cwd, agentDir, settingsManager: settings,
		noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
		additionalExtensionPaths: [resolve("packages/coding-agent/examples/extensions/blood-tools.ts")],
		extensionFactories: [createCodemodeExtension(), (pi) => {
			pi.on("tool_call", (event) => { calls.push(event.toolName); });
		}],
	});
	await loader.reload();
	assert.deepEqual(loader.getExtensions().errors, []);
	const manager = SessionManager.inMemory(cwd);
	manager.appendMessage(fauxAssistantMessage([], { stopReason: "toolUse" }));
	const { session: reference } = await createAgentSession({
		cwd, agentDir, settingsManager: settings, resourceLoader: loader, sessionManager: manager,
	});
	try {
		await reference.bindExtensions({});
		assert.ok(!reference.agent.state.tools.some((tool) => tool.name === "hunt"));
		reference.setActiveToolsByName(["blood", "codemode", "bash"]);
		const code = `const hits = (await tools.bgrep({args:["-n","--","^export ","fixture.ts"]})).output;
			return hits ? (await tools.bawk({args:["END {print NR}"],stdin:hits})).output : "0\\n";`;
		const args = { source, allow: ["bgrep", "bawk"] };
		const wrapped = ["bgrep", "bash", "bawk", "bash"];
		const variants = [
			{ agent: hunt, name: "hunt", args, sequence: ["dream_bgrep", "dream_bawk"], times: [] },
			{ agent: reference.agent, name: "blood", args, sequence: wrapped, times: [] },
			{ agent: reference.agent, name: "codemode", args: { code }, sequence: wrapped, times: [] },
		];
		console.log(`Pi session comparison: ${process.version} ${process.platform}/${process.arch}, 64 export lines, 1 warmup, 30 measured calls per path`);
		for (let round = 0; round <= 30; round++) {
			for (let index = 0; index < variants.length; index++) {
				const variant = variants[(index + round) % variants.length];
				const { agent, name, sequence, times } = variant;
				const call = fauxToolCall(name, variant.args);
				calls.length = 0;
				const start = performance.now();
				const { result, isError } = await runToolCall(call, {
					context: agent.state, tools: agent.state.tools,
					assistantMessage: fauxAssistantMessage(call, { stopReason: "toolUse" }),
					beforeToolCall: agent.beforeToolCall, afterToolCall: agent.afterToolCall,
					signal: AbortSignal.timeout(15000),
				});
				const elapsed = performance.now() - start;
				const text = result.content.map((block) => block.text).join("");
				assert.equal(isError, false, `${name}: ${text}`);
				assert.deepEqual(calls, [name, ...sequence]);
				const answer = name === "codemode" ? text.replace(/^Script completed\nWall time [\d.]+ seconds\nOutput:\n/, "") : text;
				assert.equal(answer.trimEnd(), "64", name);
				if (round) times.push(elapsed);
			}
		}
		for (const { name, sequence, times } of variants) {
			times.sort((a, b) => a - b);
			console.log(`${name} ${times.length} passed, median ${((times[14] + times[15]) / 2).toFixed(2)} ms, p95 ${times[28].toFixed(2)} ms, ${sequence.join(" > ")}`);
		}
	} finally {
		reference.dispose();
	}
}
