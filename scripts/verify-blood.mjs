import assert from "node:assert/strict";
import { access, constants, mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { runToolCall } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
	createAgentSession,
	createBashToolDefinition,
	createCodemodeExtension,
	DefaultResourceLoader,
	getAgentDir,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { initTheme, theme } from "../packages/coding-agent/dist/modes/interactive/theme/theme.js";

const { values: { profile } } = parseArgs({ options: { profile: { type: "boolean", default: false } } });
const cwd = process.cwd();
const tools = ["bgrep", "bfd", "bdu", "bjq", "bawk"];
const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
assert(isAbsolute(binDir), "BLOODBORNE_BIN_DIR must be an absolute path");
await access(process.env.BLOODBORNE_BLOODC ?? join(binDir, "bloodc"), constants.X_OK);
for (const name of tools) {
	await access(join(binDir, name), constants.X_OK);
}

process.env.BLOODBORNE = "1";
const agentDir = profile ? getAgentDir() : await mkdtemp(join(tmpdir(), "bloodborne-"));
try {
	if (!profile) process.env.PI_CODING_AGENT_DIR = agentDir;
	await verify();
} finally {
	if (!profile) await rm(agentDir, { recursive: true, force: true });
}

async function verify() {
	const settingsManager = profile ? SettingsManager.create(cwd, agentDir) : SettingsManager.inMemory();
	const calls = [];
	let spawns = 0;
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		noExtensions: !profile,
		noSkills: !profile,
		noThemes: !profile,
		noPromptTemplates: !profile,
		noContextFiles: !profile,
		additionalExtensionPaths: [],
		extensionFactories: [
			createCodemodeExtension(),
			(pi) => {
				pi.on("tool_call", (event) => {
					calls.push(event.toolName);
					if (
						event.toolName === "bgrep" &&
						((typeof event.input.stdin === "string" && event.input.stdin.includes("BLOOD_GUARD_TEST")) ||
							(Array.isArray(event.input.args) && event.input.args.some((arg) => String(arg).includes("BLOOD_GUARD_TEST"))))
					) {
						return { block: true, reason: "test block" };
					}
				});
			},
		],
	});
	await resourceLoader.reload();
	assert.deepEqual(resourceLoader.getExtensions().errors, []);
	if (profile) await checkProfile(resourceLoader, settingsManager);
	else console.log("Isolated Pi profile, built-in native Blood CLI tools");

	const sessionManager = SessionManager.inMemory(cwd);
	sessionManager.appendMessage(fauxAssistantMessage([], { stopReason: "toolUse" }));
	const { session } = await createAgentSession({
		cwd,
		agentDir,
		settingsManager,
		resourceLoader,
		sessionManager,
		tools: ["+blood"],
		customTools: profile ? [] : [createBashToolDefinition(cwd, {
			spawnHook(context) {
				spawns++;
				return context;
			},
		})],
	});

	async function run(label, source, allow, expected, sequence = [], error = false) {
		const { agent } = session;
		const call = fauxToolCall("blood", { source, allow });
		calls.length = 0;
		spawns = 0;
		const { result, isError } = await runToolCall(call, {
			context: agent.state,
			tools: agent.state.tools,
			assistantMessage: fauxAssistantMessage(call, { stopReason: "toolUse" }),
			beforeToolCall: agent.beforeToolCall,
			afterToolCall: agent.afterToolCall,
			signal: AbortSignal.timeout(15000),
		});
		const text = result.content.map((block) => block.text).join("");
		assert.equal(isError, error, `${label}: ${text}`);
		assert.match(text, expected, `${label}: ${text}`);
		assert.deepEqual(calls, ["blood", ...sequence], label);
		if (!profile) assert.equal(spawns, 0, `${label}: unexpected Bash execution`);
		console.log(`PASS ${label}: ${calls.join(" > ")}${profile ? "" : ` (${spawns} Bash starts)`}`);
	}

	try {
		await session.bindExtensions({});
		assert(session.agent.state.tools.some((tool) => tool.name === "blood"), "blood not active");
		await run("arithmetic", "fn main() needs { Output } { println(6 * 7) }", [], /^42\n$/);
		await run("five CLI tools", `fn main() needs { Tools, Output } {
			let dir = "packages/coding-agent/src/extensions/codemode"
			print(fields(files("[.]ts$",dir),"END { print NR }"))
			print(matches(search("registerBlood[(]",dir),"function registerBlood[(]"))
			print(json(disk(dir),".total_bytes"))
		}`, tools, /^[1-9]\d*\n.*function registerBlood.*\n[1-9]/, ["bfd", "bawk", "bgrep", "bgrep", "bdu", "bjq"]);
		const pipeline = 'fn main() needs { Tools, Output } { print(fields(matches("abc","a"),"{print $1}")) }';
		await run("missing downstream capability", pipeline, ["bgrep"], /capability denied: bawk/, [], true);
		const noMatch = 'fn main() needs { Tools, Output } { print(matches("abc","absent")) }';
		await run("empty allowlist", noMatch, [], /capability denied: bgrep/, [], true);
		await run("no matches", noMatch, ["bgrep"], /^$/, ["bgrep"]);
		await run("nested permission denial", pipeline.replace("abc", "BLOOD_GUARD_TEST"), ["bgrep", "bawk"],
			/test block/, ["bgrep"], true);
		await run("literal stdin", `fn main() needs { Tools, Output } { print(matches("it's $(printf x)","it")) }`,
			["bgrep"], /^it's \$\(printf x\)\n$/, ["bgrep"]);
		await run("read_lines", 'fn main() needs { Tools, Output } { print(read_lines("bloodborne", "1", "2")) }',
			["read"], /^#!\/bin\/sh\nset -eu$/, ["read"]);
		await run("read_lines count", 'fn main() needs { Tools, Output } { println(line_count(read_lines("bloodborne", "1", "2"))) }',
			["read"], /^2\n$/, ["read"]);
		await run("truncated read", 'fn main() needs { Tools, Output } { print(read_file("packages/coding-agent/src/core/agent-session.ts")) }',
			["read"], /Truncated Blood read/, ["read"], true);
		await run("missing read capability", 'fn main() needs { Tools, Output } { print(read_file("bloodborne")) }',
			["bgrep"], /capability denied: read/, [], true);
		await run("step budget", "fn main() { loop {} }", [], /step_budget_exceeded/, [], true);
		await run("division by zero", "fn main() needs { Output } { println(1/0) }", [], /division_by_zero/, [], true);
		if (!profile) {
			// Real agent dispatch, VM, nested wrappers, and second request. No provider or profile.
			const faux = createFauxCore({ api: "faux", models: [{ id: "local" }] });
			const call = fauxToolCall("blood", { source: pipeline, allow: ["bgrep", "bawk"] });
			faux.setResponses([fauxAssistantMessage(call, { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
			const { agent } = session;
			agent.state.model = faux.getModel();
			agent.streamFunction = faux.streamSimple.bind(faux);
			calls.length = 0;
			await agent.prompt("Run the fixture");
			assert.equal(faux.state.callCount, 2);
			const result = agent.state.messages.findLast((message) => message.role === "toolResult");
			assert.equal(result?.isError, false);
			assert.equal(result.content[0].text, "abc\n");
			assert.deepEqual(calls, ["blood", "bgrep", "bawk"]);
			console.log("PASS agent prompt > Blood VM > bgrep > bawk > second request");
		}
	} finally {
		session.dispose();
	}
}

async function checkProfile(loader, settings) {
	const skills = loader.getSkills().skills.map((skill) => skill.name);
	const themes = loader.getThemes().themes.map((entry) => entry.name);
	const installed = (await readdir(join(getAgentDir(), "themes"))).filter((name) => name.endsWith(".json"));
	for (const file of installed) assert(themes.includes(basename(file, ".json")), file);
	assert(skills.includes("debug") && skills.includes("ui-design"), "Expected local Pi skills");
	initTheme(settings.getTheme());
	assert.equal(theme.name, settings.getTheme());
	console.log("Profile", skills.length, "skills", installed.length, "custom themes", theme.name);
}
