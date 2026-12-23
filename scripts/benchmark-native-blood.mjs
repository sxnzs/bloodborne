#!/usr/bin/env node
// Compares cold startup of the native Blood port with stock Pi on offline CLI tasks.
// Usage: node scripts/benchmark-native-blood.mjs [--runs N] [--write]
//   --runs N   Timed runs per task and binary, after one warmup (default 10).
//   --write    Also write artifacts/verify/native-blood-benchmark.md.
// BLOODBORNE_BIN and PI_BIN choose other binaries.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	accessSync,
	constants,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { availableParallelism, cpus, homedir, release, tmpdir, type } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const reportPath = join(root, "artifacts/verify/native-blood-benchmark.md");
const timeTool = "/usr/bin/time";
const mib = 1024 * 1024;

// `expect` proves both binaries did the task. For --list-models it also proves that no credentials leaked in.
const tasks = [
	{ name: "--version", args: ["--version"], expect: /^\d+\.\d+\.\d+/ },
	{ name: "--help", args: ["--help"], expect: /^Usage:/m },
	{ name: "--list-models", args: ["--list-models"], expect: /^No models available/m },
];

const { values: options } = parseArgs({
	options: { runs: { type: "string", default: "10" }, write: { type: "boolean", default: false } },
});
const runs = Number(options.runs);
assert(Number.isInteger(runs) && runs > 0, `--runs must be a positive integer, got ${options.runs}`);

const scratch = mkdtempSync(join(tmpdir(), "native-blood-benchmark-"));
const cwd = join(scratch, "cwd");
mkdirSync(cwd);
try {
	const summary = benchmark();
	console.log(resultTable(summary));
	console.log(JSON.stringify(summary));
	if (options.write) {
		mkdirSync(dirname(reportPath), { recursive: true });
		writeFileSync(reportPath, report(summary));
		console.log(`Wrote ${relative(root, reportPath)}`);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

function benchmark() {
	const bloodborne = executable(resolve(process.env.BLOODBORNE_BIN ?? join(root, "blood/out/bloodborne")));
	const pi = findPi();
	const subjects = [
		{ name: "bloodborne", bin: bloodborne },
		{ name: "pi", bin: pi },
	];
	const summary = {
		timestamp: new Date().toISOString(),
		runs,
		os: type(),
		kernel: release(),
		arch: process.arch,
		cpu: cpuModel(),
		cores: availableParallelism(),
		rssTool: existsSync(timeTool) ? timeTool : null,
		bloodborne: { path: shown(bloodborne), version: version(bloodborne), binaryBytes: statSync(bloodborne).size },
		pi: { path: shown(pi), version: version(pi), ...piSizes(pi) },
		tasks: [],
	};
	for (const task of tasks) {
		const samples = { bloodborne: { ms: [], rss: [] }, pi: { ms: [], rss: [] } };
		// Round 0 is the warmup. The order flips every round, so neither binary always runs on the warmer machine.
		for (let round = 0; round <= runs; round++) {
			const order = round % 2 === 0 ? subjects : subjects.toReversed();
			for (const { name, bin } of order) {
				const { ms } = run(bin, task);
				if (round > 0) samples[name].ms.push(ms);
			}
			if (round === 0 || !summary.rssTool) continue;
			// Memory gets its own runs, so the wall times never include the time wrapper.
			for (const { name, bin } of order) samples[name].rss.push(peakRss(bin, task));
		}
		const results = { bloodborne: stats(samples.bloodborne), pi: stats(samples.pi) };
		summary.tasks.push({
			name: task.name,
			...results,
			speedup: round2(results.pi.medianMs / results.bloodborne.medianMs),
		});
	}
	return summary;
}

/** The pi to compare with: PI_BIN, else Pi's managed install, else the first `pi` on PATH. */
function findPi() {
	if (process.env.PI_BIN) return executable(resolve(process.env.PI_BIN));
	const onPath = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, "pi"));
	const found = [join(homedir(), ".pi/agent/bin/pi"), ...onPath].find((path) => existsSync(path));
	assert(found, "No pi found. Set PI_BIN.");
	return executable(found);
}

function executable(path) {
	accessSync(path, constants.X_OK);
	return path;
}

/** Runs one task in an empty directory with an empty profile, and returns its wall time and output. */
function run(bin, task, wrapper = []) {
	const agentDir = mkdtempSync(join(scratch, "agent-"));
	const { PATH, HOME, LANG, TMPDIR, XDG_DATA_HOME } = process.env;
	// Only these variables pass through: no API keys, NODE_OPTIONS or Pi settings from the caller.
	const env = { PATH, HOME, LANG, TMPDIR, XDG_DATA_HOME, PI_OFFLINE: "1", PI_CODING_AGENT_DIR: agentDir };
	const [command, ...args] = [...wrapper, bin, ...task.args];
	const start = performance.now();
	const result = spawnSync(command, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	const ms = performance.now() - start;
	if (result.error) throw result.error;
	assert.equal(result.status, 0, `${bin} ${task.name} failed: ${result.stderr}`);
	assert.match(result.stdout, task.expect, `${bin} ${task.name}: unexpected output`);
	return { ms, stdout: result.stdout, stderr: result.stderr };
}

/** Peak resident memory in MiB, or null when the time tool does not report it. */
function peakRss(bin, task) {
	const { stderr } = run(bin, task, [timeTool, process.platform === "darwin" ? "-l" : "-v"]);
	const linux = stderr.match(/Maximum resident set size \(kbytes\): (\d+)/);
	if (linux) return (Number(linux[1]) * 1024) / mib;
	const mac = stderr.match(/(\d+)\s+maximum resident set size/);
	return mac ? Number(mac[1]) / mib : null;
}

function stats({ ms, rss }) {
	const known = rss.filter((value) => value !== null);
	return {
		medianMs: round2(median(ms)),
		p95Ms: round2(ms.toSorted((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1]),
		medianRssMiB: known.length > 0 ? round2(median(known)) : null,
	};
}

function median(values) {
	const sorted = values.toSorted((a, b) => a - b);
	const middle = sorted.length >> 1;
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function round2(value) {
	return Math.round(value * 100) / 100;
}

function version(bin) {
	return run(bin, tasks[0]).stdout.trim();
}

/** The size of Pi's entry point, and of the npm package around it when there is one. */
function piSizes(bin) {
	const entry = piEntry(bin);
	const sizes = { entrypoint: shown(entry), entrypointBytes: statSync(entry).size, packageBytes: null };
	for (let dir = dirname(entry); dir !== dirname(dir); dir = dirname(dir)) {
		const manifest = join(dir, "package.json");
		if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).name) {
			return { ...sizes, packageBytes: directoryBytes(dir) };
		}
	}
	return sizes;
}

/** Follows links, and the shell launcher of Pi's managed install, to the file that Node or the kernel runs. */
function piEntry(bin) {
	const launcher = realpathSync(bin);
	const install = join(dirname(launcher), "../install");
	const current = join(install, "current-version");
	if (!existsSync(current)) return launcher;
	return realpathSync(join(install, "releases", readFileSync(current, "utf8").trim(), "node_modules/.bin/pi"));
}

function directoryBytes(dir) {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0);
}

function cpuModel() {
	const model = cpus()[0]?.model.trim();
	if (model && model !== "unknown") return model;
	// Node cannot name most ARM CPUs on Linux; lscpu can.
	const lscpu = spawnSync("lscpu", { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
	return lscpu.stdout?.match(/^Model name:\s*(.+)$/m)?.[1] ?? "unknown";
}

/** A path for the report: relative to the checkout, else with the home directory shortened. */
function shown(path) {
	if (path.startsWith(`${root}/`)) return relative(root, path);
	return path.startsWith(`${homedir()}/`) ? `~/${relative(homedir(), path)}` : path;
}

function resultTable({ tasks }) {
	const rows = tasks.flatMap(({ name, bloodborne, pi, speedup }) => [
		row(name, "bloodborne", bloodborne, `${speedup.toFixed(1)}x`),
		row(name, "pi", pi, "1.0x"),
	]);
	return [
		"| Task | Binary | Median (ms) | p95 (ms) | Median peak RSS (MiB) | Speedup (pi / bloodborne) |",
		"| --- | --- | ---: | ---: | ---: | ---: |",
		...rows,
	].join("\n");
}

function row(task, name, { medianMs, p95Ms, medianRssMiB }, speedup) {
	const rss = medianRssMiB === null ? "n/a" : medianRssMiB.toFixed(1);
	return `| \`${task}\` | ${name} | ${medianMs.toFixed(2)} | ${p95Ms.toFixed(2)} | ${rss} | ${speedup} |`;
}

function report(summary) {
	const { bloodborne, pi } = summary;
	const size = (bytes) => `${(bytes / mib).toFixed(2)} MiB (${bytes} bytes)`;
	const piPackage =
		pi.packageBytes === null ? "" : `, package ${size(pi.packageBytes)} without its dependencies or Node`;
	const memory = summary.rssTool
		? `Peak RSS comes from separate runs under \`${summary.rssTool}\`, so wall times exclude that wrapper.`
		: `Peak RSS was not measured, because \`${timeTool}\` is not installed.`;
	return `# Native Blood port against stock Pi: cold startup

Generated by \`node scripts/benchmark-native-blood.mjs --runs ${summary.runs} --write\`.

| | |
| --- | --- |
| Timestamp | ${summary.timestamp} |
| OS | ${summary.os} ${summary.kernel} ${summary.arch} |
| CPU | ${summary.cpu}, ${summary.cores} cores |
| bloodborne | ${bloodborne.version}, \`${bloodborne.path}\`, binary ${size(bloodborne.binaryBytes)} |
| pi | ${pi.version}, \`${pi.path}\` |
| pi files | entry point \`${pi.entrypoint}\`, ${pi.entrypointBytes} bytes${piPackage} |

${resultTable(summary)}

## Method

- Each task ran ${summary.runs} timed times per binary after one warmup. The order flipped every round.
- Every run was a new process in an empty directory, with an empty agent directory, \`PI_OFFLINE=1\` and no API keys.
- Wall time runs from process spawn to exit with all output read. p95 is the nearest-rank value.
- ${memory}
- These tasks cover startup only. They say nothing about model latency, tool speed or long sessions.
`;
}
