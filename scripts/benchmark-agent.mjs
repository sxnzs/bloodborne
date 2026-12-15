// Live, opt-in comparison of two CLIs. Run from the checkout; see artifacts/verify/agent-baseline/README.md.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { metrics, record, summarize } from "./agent-metrics.mjs";

const { values } = parseArgs({ options: {
	live: { type: "boolean" }, compact: { type: "boolean" }, vanilla: { type: "string" }, wrappers: { type: "string" },
	model: { type: "string" }, rounds: { type: "string", default: "2" },
} });
const rounds = Number(values.rounds);
assert(values.live && values.vanilla && values.model && Number.isInteger(rounds) && rounds > 0 && rounds <= 20,
	"Requires --live --vanilla PATH --model PROVIDER/MODEL [--wrappers PATH] [--compact] [--rounds 1..20]. Uses provider quota.");
const wrappers = values.wrappers && resolve(values.wrappers);
const cli = { pi: resolve(values.vanilla), bloodborne: resolve("bloodborne") };
assert.notEqual(cli.pi, cli.bloodborne);
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith("BLOODBORNE") || key.startsWith("PI_SESSION_")) delete env[key];
const versions = Object.values(cli).map((bin) => execFileSync(bin, ["--offline", "--version"], { env, encoding: "utf8" }).trim());
assert.deepEqual(versions, ["1.9.1", "1.9.1"], "Use the fork's matching upstream release");
const config = {
	version: versions[0], node: process.version, platform: `${process.platform}/${process.arch}`,
	model: values.model, thinking: "low", rounds, compact: values.compact ?? false,
	wrapperSha256: wrappers ? createHash("sha256").update(readFileSync(wrappers)).digest("hex") : null,
};
const files = {
	"src/window.js": "export function inWindow(start, end, time) {\n  return time >= start && time <= end;\n}\n",
	"src/tariffs.js": "export function tierCode(points) {\n  return points >= 73 ? 'K6' : 'L2';\n}\n",
	"tests/tariffs.js": "assert.equal(tierCode(20), 'L2'); // TODO: edge case\n",
};
for (let i = 0; i < 40; i++) {
	files[`src/clients/client-${i}.js`] = `import { tierCode } from '../tariffs.js';\nexport const code = tierCode(${i});\n` +
		(i % 3 === 0 ? "// TODO: migrate\n" : "") + (i % 7 === 0 ? "// TODO: review TODO list\n" : "");
}
const tasks = [
	{ name: "count", prompt: "How many lines under src contain the literal TODO? Count each line once. Reply only with the number.", answer: "20" },
	{ name: "trace", prompt: "Find the definition of tierCode and its test. Reply only with the definition file, test file and return value for 73, separated by spaces. Use project-relative paths without ./ or quotes.", answer: "src/tariffs.js tests/tariffs.js K6" },
	{ name: "fix", prompt: "Make inWindow exclude its end while still including its start. Change only the incorrect comparison operator in the implementation. Reply DONE.", patch: "src/window.js" },
];
const root = mkdtempSync(join(tmpdir(), "pi-pair-"));
const cwd = join(root, "project");
const rows = [];
try {
	for (let round = 0; round < rounds; round++) {
		for (const [index, task] of tasks.entries()) {
			const order = Object.keys(cli);
			if ((round + index) % 2) order.reverse();
			for (const arm of order) {
				for (const [path, source] of Object.entries(files)) {
					mkdirSync(join(cwd, dirname(path)), { recursive: true });
					writeFileSync(join(cwd, path), source);
				}
				const row = run(arm, task);
				rows.push({ round, arm, task: task.name, ...row });
				const toolErrors = Object.values(row.tools).reduce((sum, tool) => sum + tool.errors, 0);
				console.error(round, arm, task.name, row.passed ? "PASS" : "FAIL", row.wallMs, "ms",
					row.firstPrompt, "first prompt", row.totalTokens, "total tokens", row.turns, "turns", toolErrors, "tool errors");
				rmSync(cwd, { recursive: true, force: true });
			}
		}
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}
const summary = Object.fromEntries(Object.keys(cli).map((arm) => [arm, summarize(rows.filter((r) => r.arm === arm))]));
console.log(JSON.stringify({ config, summary, rows }, null, 2));

function run(arm, task) {
	const compact = arm === "bloodborne" && config.compact;
	const tools = arm === "bloodborne"
		? ["read", "edit", "blood_scout", "codemode", "bgrep", "bfd"]
		: ["read", "grep", "find", "ls", "edit"];
	const extensions = [];
	if (arm === "bloodborne") {
		extensions.push("-e", "builtin:codemode");
		if (wrappers) extensions.push("-e", wrappers);
	}
	const args = ["--offline", "--no-session", "--no-extensions", ...extensions, "--no-skills", "--no-context-files",
		"--no-mcp", "--no-themes", "--no-prompt-templates", "--no-approve", "--mode", "json", "--model", config.model,
		"--thinking", config.thinking, "--tools", tools.join(","), `Work only inside the current project. ${task.prompt}`];
	const start = performance.now();
	const child = spawnSync(cli[arm], args, {
		env: compact ? { ...env, BLOODBORNE_COMPACT: "1" } : env,
		cwd, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", maxBuffer: 16 << 20,
	});
	const wallMs = Math.round(performance.now() - start);
	// An incomplete stream cannot provide trustworthy usage. Invalidate the batch instead of scoring it as cheap.
	if (child.error) throw child.error;
	assert.equal(child.status, 0, `${arm} exited ${child.status}; check auth, model and wrappers`);
	const stats = metrics();
	let last, declared, settled = false;
	for (const line of child.stdout.trimEnd().split("\n")) {
		const event = JSON.parse(line);
		if (event.type === "agent_settled") settled = !event.aborted;
		if (event.type !== "message_end") continue;
		const m = event.message;
		if (m.role === "system") declared = m.toolsAdded.map((t) => t.name);
		if (m.role === "assistant") {
			assert.equal(`${m.provider}/${m.model}`, config.model);
			assert.equal(m.thinkingLevel, config.thinking);
			last = m;
		}
		record(stats, m);
	}
	// The JSON transcript lists active tools, before request-only declaration filtering.
	assert.deepEqual(declared?.sort(), tools.sort(), "Unexpected active tools");
	assert(settled && last && stats.totalTokens > 0, "Incomplete session or missing provider usage");
	const answer = last.content.filter((p) => p.type === "text").map((p) => p.text).join("").trim();
	const entries = readdirSync(cwd, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory());
	const treeOK = entries.length === Object.keys(files).length && entries.every((e) => {
		const path = join(e.parentPath, e.name).slice(cwd.length + 1);
		if (!e.isFile() || !Object.hasOwn(files, path)) return false;
		const expected = path === task.patch ? files[path].replace("<=", "<") : files[path];
		return readFileSync(join(cwd, path), "utf8") === expected;
	});
	const answerOK = !task.answer || answer === task.answer;
	const passed = last.stopReason === "stop" && answerOK && treeOK;
	return { passed, treeOK, answerOK, wallMs, ...stats };
}
