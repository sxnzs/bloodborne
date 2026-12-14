// Recompute the recorded decision without executing the worker, Pi or the benchmark code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

function load(file, expected) {
	const bytes = gunzipSync(readFileSync(new URL(file, import.meta.url)));
	assert.equal(createHash("sha256").update(bytes).digest("hex"), expected, file);
	return JSON.parse(bytes);
}

const corpus = "334362be79477c5bbf726e1edccfcceba57561567cf94157aa7e42cb623d8970";
const traces = load("../turns/conversations.json.gz", corpus);
const data = load("measurements.json.gz", "77c008794b1044fa63fdad63eab0cd0077e7e2102147b2a9b09942112bc5a143");
const lines = readFileSync(new URL("summary.txt", import.meta.url), "utf8").split("\n");
const { variants, orders, rows, rounds, warmups, coldRounds, worker, ipc } = data;
assert.equal(data.identity.trace, corpus);
assert.deepEqual(variants, ["ts", "fold", "seed", "worker"]);
assert.deepEqual([rounds, warmups, coldRounds], [1200, 400, 100]);
assert.deepEqual(Object.keys(rows).sort(), Object.keys(traces).sort());
assert.deepEqual(worker.rss.map(({ after }) => after), Object.keys(rows));
assert.deepEqual([ipc.calls, ipc.profiled, ipc.native.length, ipc.echo.length], [244, 24400, rounds, rounds]);
assert.equal(orders.length, 4);
for (const order of orders) assert.deepEqual([...order].sort(), [0, 1, 2, 3]);
for (const i of variants.keys()) {
	assert.equal(new Set(orders.map((o) => o[i])).size, 4);
	assert.equal(new Set(orders.map((o) => o[o.indexOf(i) + 1])).size, 4);
}

// Count from the high end, including the lower middle sample for even-length medians.
const rank = (xs, p = 95) => xs.toSorted((a, b) => b - a)[Math.floor(xs.length * (100 - p) / 100)];
const median = (xs) => rank(xs, 50);
const percent = (x, base) => (100 * (x - base)) / base;
const pair = (xs) => `${median(xs).toFixed(2)}/${rank(xs).toFixed(2)}`;

// Unlike the benchmark, sort observations once, then weight each by its conversation's draw count.
function bootstrap(groups, field) {
	const sorted = variants.map((_, i) => groups.flatMap((g, id) =>
		[g[i][field]].flat().map((value) => ({ value, id }))).sort((a, b) => b.value - a.value));
	const weights = new Uint32Array(groups.length);
	const estimates = variants.map(() => []);
	let seed = 12345;
	for (let trial = 0; trial < 1000; trial++) {
		weights.fill(0);
		for (let draw = 0; draw < groups.length; draw++) {
			seed = (1664525 * seed + 1013904223) % 2 ** 32;
			weights[Math.floor((seed * groups.length) / 2 ** 32)]++;
		}
		const p95 = sorted.map((samples) => {
			let skip = Math.floor(samples.length / 20);
			for (const { value, id } of samples) {
				skip -= weights[id];
				if (skip < 0) return value;
			}
			assert.fail("Missing weighted percentile");
		});
		for (const i of variants.keys()) estimates[i].push(percent(p95[i], p95[0]));
	}
	return estimates.map((xs) => [rank(xs, 2.5), rank(xs, 97.5)]);
}

const primary = ["text", "guarded", "parallel", "cancel", "prepare", "eight", "five", "combined"];
assert.deepEqual(Object.keys(rows).slice(0, 8), primary);
const passes = [0, 0, 0, 0];
const rates = [];
const errors = [];
const positions = [];
const blocks = [];
let calls = 0;
let turns = 0;
let records = 0;
let workerWithin = 0;
function penalty(groups) {
	return percent(rank(groups.flatMap((g) => g[3].turns)), rank(groups.flatMap((g) => g[0].turns)));
}

for (const [name, { warm, cold }] of Object.entries(rows)) {
	const { trace, decisions } = traces[name];
	const count = trace.filter((e) => e.type === "request").length;
	turns += count;
	calls += decisions.length;
	records += trace.length;
	assert.equal(warm.length, rounds);
	assert.equal(cold?.length, primary.includes(name) ? coldRounds : undefined);
	for (const group of warm.concat(cold ?? [])) {
		assert.equal(group.length, 4);
		for (const row of group) {
			assert.equal(row.turns.length, count);
			assert.ok(row.turns.every((us) => us > 0 && Number.isFinite(us)));
			assert.ok(Math.abs(row.total - row.turns.reduce((a, b) => a + b)) < 0.004);
		}
	}
	if (penalty(warm) <= 10) workerWithin++;
	const added = median(warm.map((g) => g[3].total - g[0].total));
	if (rates.length < 6) rates.push(added / decisions.length);
	else errors.push(Math.abs(percent(median(rates) * decisions.length, added)));
	const times = variants.map((_, i) => warm.flatMap((g) => g[i].turns));
	if (!cold) {
		assert.ok(lines.includes(`${name} warm only: ${variants.map((v, i) => `${v}=${pair(times[i])}`).join(" ")}`));
		continue;
	}
	for (const group of cold) {
		const w = group[3];
		assert.ok(w.hostKiB > 0 && w.workerKiB > 0);
		assert.equal(w.peakKiB, w.hostKiB + w.workerKiB);
	}
	for (const i of variants.keys()) positions.push(penalty(warm.filter((_, j) => orders[j % 4][i] === 3)));
	for (let j = 0; j < rounds; j += 100) blocks.push(penalty(warm.slice(j, j + 100)));
	const peaks = variants.map((_, i) => cold.map((g) => g[i].peakKiB));
	const time = bootstrap(warm, "turns");
	const memory = bootstrap(cold, "peakKiB");
	for (const [i, variant] of variants.entries()) {
		const line = lines.find((s) => s.startsWith(`${name} ${variant} turn=`));
		assert.ok(line.includes(`turn=${pair(times[i])} total=${pair(warm.map((g) => g[i].total))}`));
		assert.ok(line.includes(`peak=${pair(peaks[i])} maxKiB=${Math.max(...peaks[i])}`));
		if (i === 0) continue;
		for (const [label, samples, bounds] of [["time", times, time[i]], ["peak", peaks, memory[i]]]) {
			const delta = percent(rank(samples[i]), rank(samples[0]));
			assert.ok(line.includes(`${label}=${delta.toFixed(1)}% CI=[${bounds.map((n) => n.toFixed(1)).join(", ")}]%`), line);
		}
		const within = Math.max(time[i][1], memory[i][1]) <= 10;
		const over = Math.max(time[i][0], memory[i][0]) > 10;
		assert.ok(line.endsWith(`10% gate: ${within ? "within" : over ? "over" : "inconclusive"}`));
		if (within) passes[i]++;
	}
}
assert.deepEqual([Object.keys(rows).length, turns, records, calls], [31, 63, 3392, 244]);
assert.equal(worker.count, calls * (warmups + rounds));
console.log("PASS both digests, sample shapes, peak sums, warm percentiles, 48 paired intervals and 24 gate labels");
console.log(`Within both limits: fold ${passes[1]}/8, seed ${passes[2]}/8, worker ${passes[3]}/8`);
console.log(`Worker within 10% on warm p95 point estimates: ${workerWithin}/31. Echo/native µs: ${pair(ipc.echo)}, ${pair(ipc.native)}`);
console.log(`Smallest worker penalty by rotation: ${Math.min(...positions).toFixed(2)}%, by block: ${Math.min(...blocks).toFixed(2)}%`);
console.log(`${median(rates).toFixed(2)} µs per decision, median absolute error on ${errors.length} other scenarios: ${median(errors).toFixed(2)}%`);
