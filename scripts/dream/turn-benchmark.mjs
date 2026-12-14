// Time real turns with a zero-delay faux stream. No tracing, launches or compilation inside a warm conversation.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { invoke } from "./runtime.mjs";
import { runTableLoop } from "./turn-built.mjs";
import { conversations, converse, runTypeScript, sample } from "./turn-fixtures.mjs";
import { boundedFrames } from "./turn-frames.mjs";
import { runBloodLoop } from "./turn-loop.mjs";
import { folded, precompute } from "./turn-policy.mjs";
import { withWorker } from "./turn-worker.mjs";
import { coldWorker, profileWorker, residentKiB, workerEntry } from "./turn-worker-benchmark.mjs";

const workloads = ["text", "guarded", "parallel", "cancel", "prepare", "eight", "five", "combined"].map((name) => {
	const scenario = conversations.find((s) => s.name === name);
	assert.ok(scenario, `Missing workload ${name}`);
	return scenario;
});
const localVariants = ["ts", "js", "small", "fold"];
const workerVariants = ["ts", "fold", "seed", "worker"];
const rotations = [[0, 1, 3, 2], [1, 2, 0, 3], [2, 3, 1, 0], [3, 0, 2, 1]];
// Every rotation follows every rotation once, including across the cycle boundary.
// Otherwise the built table follows a worker reply twice as often as Pi does.
const balanced = [0, 1, 2, 3, 0, 0, 2, 1, 1, 3, 2, 2, 0, 3, 3, 1].map((i) => rotations[i]);
const warmups = 400;
const rounds = 1200;
const coldRounds = 100;

function runner(variant, decide, request) {
	switch (variant) {
		case "ts": return runTypeScript;
		case "js": return runBloodLoop.bind(null, decide);
		case "small": return runBloodLoop.bind(null, precompute(decide, boundedFrames()));
		case "fold": return runBloodLoop.bind(null, folded(decide));
		case "seed": return runTableLoop;
		case "worker": return runBloodLoop.bind(null, request);
		default: throw new Error(`Unknown variant ${variant}`);
	}
}

function coldEntry(variant, js, worker) {
	const module = (name) => JSON.stringify(new URL(`./turn-${name}.mjs`, import.meta.url).href);
	let code = `import { cold, runTypeScript } from ${module("fixtures")};\n`;
	if (variant === "ts") return `${code}await cold(runTypeScript);\n`;
	if (variant === "seed") return `${code}import { runTableLoop } from ${module("built")};\nawait cold(runTableLoop);\n`;
	code += `import { runBloodLoop } from ${module("loop")};\n`;
	if (variant === "worker") return code + workerEntry(module("worker"), worker.binary);
	code += `const decide = ${js};\n`;
	if (variant === "js") return `${code}await cold(runBloodLoop.bind(null, decide));\n`;
	code += `import { folded, precompute } from ${module("policy")};\nimport { boundedFrames } from ${module("frames")};\n`;
	return `${code}await cold(runBloodLoop.bind(null, ${variant === "small" ? "precompute(decide, boundedFrames())" : "folded(decide)"}));\n`;
}

async function warmRuns(scenarios, engines, { orders, rounds }, afterScenario) {
	const rows = {};
	for (const scenario of scenarios) {
		const warm = [];
		for (let i = -warmups; i < rounds; i++) {
			const group = [];
			for (const index of orders[(i + warmups) % orders.length]) {
				group[index] = sample(await converse(scenario, engines[index]));
			}
			for (const row of group.slice(1)) assert.deepEqual(row.result, group[0].result, `${scenario.name}: warm output`);
			if (i >= 0) warm.push(group.map((row) => row.metrics));
		}
		rows[scenario.name] = { warm };
		afterScenario?.(scenario.name);
	}
	return rows;
}

function coldRuns(root, js, { orders, variants, rows }, traces, worker) {
	const files = variants.map((variant) => {
		const file = join(root, `${variant}.mjs`);
		// The compiler output is trusted build input, not a command-line or provider-supplied program.
		writeFileSync(file, coldEntry(variant, js, worker));
		return file;
	});
	for (const scenario of workloads) {
		const cold = [];
		for (let i = 0; i < coldRounds; i++) {
			const group = [];
			for (const index of orders[i % orders.length]) {
				const launch = (...args) => invoke(process.execPath, [files[index], scenario.name, ...args], "",
					{ env: { HOME: root }, cwd: root, maxBuffer: 262144, timeout: 15000 });
				group[index] = variants[index] === "worker"
					? coldWorker(launch, traces[scenario.name].decisions.length)
					: JSON.parse(launch());
			}
			for (const row of group.slice(1)) assert.deepEqual(row.result, group[0].result, `${scenario.name}: cold output`);
			cold.push(group.map((row) => row.metrics));
		}
		rows[scenario.name].cold = cold;
	}
}

function percentile(samples, p) {
	const sorted = samples.toSorted((a, b) => a - b);
	return sorted[Math.ceil(sorted.length * p) - 1];
}

function pair(samples) {
	return [percentile(samples, 0.5), percentile(samples, 0.95)].map((v) => v.toFixed(2)).join("/");
}

function ratio(current, reference) {
	return 100 * (percentile(current, 0.95) / percentile(reference, 0.95) - 1);
}

// Resample conversations, keeping all their turns and matched engine observations together.
function interval(groups, index, observe) {
	let seed = 12345;
	const estimates = [];
	for (let i = 0; i < 1000; i++) {
		const control = [];
		const test = [];
		for (let n = 0; n < groups.length; n++) {
			seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
			const group = groups[Math.floor((seed / 2 ** 32) * groups.length)];
			control.push(...observe(group[0]));
			test.push(...observe(group[index]));
		}
		estimates.push(ratio(test, control));
	}
	return [0.025, 0.975].map((p) => percentile(estimates, p));
}

function comparison(warm, cold, index, turns, peak) {
	const time = interval(warm, index, (row) => row.turns);
	const memory = interval(cold, index, (row) => [row.peakKiB]);
	const label = time[0] > 10 || memory[0] > 10 ? "over" : time[1] > 10 || memory[1] > 10 ? "inconclusive" : "within";
	const describe = (values, bounds) =>
		`${ratio(values[index], values[0]).toFixed(1)}% CI=[${bounds.map((x) => x.toFixed(1)).join(", ")}]%`;
	return ` p95 vs ts: time=${describe(turns, time)} peak=${describe(peak, memory)} 10% gate: ${label}`;
}

function report(rows, variants) {
	console.log("p50/p95. Warm: us per turn, total, first text and abort to return. Cold: ms from Node start, peak KiB per fresh process.");
	for (const [name, { warm, cold }] of Object.entries(rows)) {
		const turns = variants.map((_, i) => warm.flatMap((group) => group[i].turns));
		if (!cold) {
			console.log(`${name} warm only: ${variants.map((v, i) => `${v}=${pair(turns[i])}`).join(" ")}`);
			continue;
		}
		const peak = variants.map((_, i) => cold.map((group) => group[i].peakKiB));
		for (const [i, variant] of variants.entries()) {
			const first = warm.map((group) => group[i].firstText);
			const cancel = warm.map((group) => group[i].cancel);
			const fresh = cold.map((group) => group[i]);
			console.log(`${name} ${variant} turn=${pair(turns[i])} total=${pair(warm.map((group) => group[i].total))}` +
				(first[0] === undefined ? "" : ` first=${pair(first)}`) +
				(cancel[0] === undefined ? "" : ` cancel=${pair(cancel)}`) +
				` coldReady=${pair(fresh.map((row) => row.readyMs))} coldEnd=${pair(fresh.map((row) => row.endMs))}` +
				(first[0] === undefined ? "" : ` coldFirst=${pair(fresh.map((row) => row.readyMs + row.firstText / 1000))}`) +
				(cancel[0] === undefined ? "" : ` coldCancelUs=${pair(fresh.map((row) => row.cancel))}`) +
				(variant !== "worker" ? "" : ` hostKiB=${pair(fresh.map((r) => r.hostKiB))} workerKiB=${pair(fresh.map((r) => r.workerKiB))}`) +
				` peak=${pair(peak[i])} maxKiB=${Math.max(...peak[i])}` +
				(i ? comparison(warm, cold, i, turns, peak) : ""));
		}
	}
}

function profile(traces, decide) {
	const policy = [decide, precompute(decide, boundedFrames()), folded(decide)];
	const samples = {};
	for (const { name } of workloads) {
		const calls = traces[name].decisions;
		const rows = [];
		for (let round = -warmups; round < rounds; round++) {
			const group = [];
			for (let position = 0; position < policy.length; position++) {
				const index = (round + warmups + position) % policy.length;
				const next = policy[index];
				let valid = true;
				const start = performance.now();
				for (const { frame, answer } of calls) {
					if (next(frame) !== answer) valid = false;
				}
				group[index] = Math.round((performance.now() - start) * 1e6) / 1000;
				assert.ok(valid);
			}
			if (round >= 0) rows.push(group);
		}
		samples[name] = rows;
		const report = localVariants.slice(1).map((variant, i) => `${variant}=${pair(rows.map((row) => row[i]))}`);
		console.log(`${name} ${calls.length} recorded decisions only, us/conversation: ${report.join(" ")}`);
	}
	return samples;
}

export async function benchmark(root, js, decide, output, identity, traces, mode) {
	const worker = mode.kind === "worker" ? mode.worker : undefined;
	const variants = worker ? workerVariants : mode.kind === "table" ? ["ts", "seed"] : localVariants;
	const orders = mode.kind === "table" ? [[0, 1], [1, 0]] : balanced;
	const host = { node: process.version, platform: process.platform, arch: process.arch, cpu: cpus()[0].model };
	const data = { host, identity, variants, orders, warmups, rounds: mode.kind === "table" ? 4800 : rounds, coldRounds };
	console.log(`${host.cpu} ${host.platform}/${host.arch}; ${warmups} warmups, ${data.rounds} warm, ${coldRounds} cold per variant/workload`);
	console.log(`Fresh Node latency trials: ${workloads.length * coldRounds * variants.length}. Intervals: 95% paired bootstrap.`);
	const scenarios = [...workloads, ...conversations.filter((scenario) => !workloads.includes(scenario))];
	if (worker) {
		console.log("ts = Pi; fold = JS-seeded table; seed = built turn.table; worker = native per decision.");
		console.log(`Frozen corpus SHA-256 ${identity.trace}; rustc build ${worker.buildMs.toFixed(2)} ms, excluded.`);
		console.log("Worker memory: sum of process peaks in separate instrumented trials, not simultaneous RSS.");
		const rss = [];
		const { result, count } = await withWorker(worker.binary, [], async (request, pid) => {
			const engines = variants.map((v) => runner(v, decide, request));
			return warmRuns(scenarios, engines, data, (after) => rss.push({ after, kiB: residentKiB(pid) }));
		});
		const decisions = Object.values(traces).reduce((n, trace) => n + trace.decisions.length, 0);
		assert.equal(count, decisions * (warmups + rounds));
		console.log(`PASS one worker, ${count} ordered warm requests including warmup. RSS snapshots: ${rss[0].kiB} to ${rss.at(-1).kiB} KiB.`);
		data.rows = result;
		data.worker = { count, rss, buildMs: worker.buildMs };
		data.ipc = await profileWorker(worker.binary, traces, warmups, rounds);
		console.log(`Recorded corpus us per round trip: echo=${pair(data.ipc.echo)} native=${pair(data.ipc.native)}; instrumented policy mean=${data.ipc.computeUs.toFixed(3)}`);
	} else if (mode.kind === "table") {
		console.log(`ts = Pi; seed = built turn.table. No worker during timing. Frozen corpus SHA-256 ${identity.trace}`);
		data.rows = await warmRuns(scenarios, [runTypeScript, runTableLoop], data);
	} else {
		console.log("ts = Pi, js = Blood-generated JS, small = 62 precomputed verdicts, fold = same table with grouped flags. In-process only; no VM or native timings.");
		data.rows = await warmRuns(workloads, variants.map((v) => runner(v, decide)), data);
		data.policyUs = profile(traces, decide);
	}
	coldRuns(root, js, data, traces, worker);
	writeFileSync(output, JSON.stringify(data), { flag: "wx" });
	report(data.rows, variants);
}
