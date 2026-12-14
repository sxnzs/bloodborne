// Reconstruct the table comparisons from saved samples without importing the verifier or either loop.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const read = (file) => readFileSync(new URL(file, import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const table = read("turn.table");
const corpus = gunzipSync(read("../turns/conversations.json.gz"));
assert.equal(sha(corpus), "334362be79477c5bbf726e1edccfcceba57561567cf94157aa7e42cb623d8970");
const traces = JSON.parse(corpus);
const primary = ["text", "guarded", "parallel", "cancel", "prepare", "eight", "five", "combined"];
const rank = (xs, p) => xs.toSorted((a, b) => b - a)[Math.floor(xs.length * (100 - p) / 100)];
const pair = (xs) => [50, 95].map((p) => rank(xs, p).toFixed(2)).join("/");
const delta = (x, base) => 100 * (x - base) / base;

// Draw conversation counts, then walk the upper tail of the sorted observations by weight.
function checkMetric(groups, index, field, line) {
	const samples = [0, index].map((i) => groups.flatMap((g, id) =>
		[g[i][field]].flat().map((value) => ({ id, value }))).sort((a, b) => b.value - a.value));
	const counts = new Uint32Array(groups.length);
	function p95(values) {
		let remaining = Math.floor(values.length / 20);
		for (const { id, value } of values) {
			remaining -= counts[id];
			if (remaining < 0) return value;
		}
		assert.fail("Incomplete weighted sample");
	}
	counts.fill(1);
	const point = delta(p95(samples[1]), p95(samples[0]));
	const draws = [];
	let seed = 12345;
	for (let trial = 0; trial < 1000; trial++) {
		counts.fill(0);
		for (let draw = 0; draw < groups.length; draw++) {
			seed = (1664525 * seed + 1013904223) % 2 ** 32;
			counts[Math.floor(groups.length * seed / 2 ** 32)]++;
		}
		draws.push(delta(p95(samples[1]), p95(samples[0])));
	}
	const low = rank(draws, 2.5);
	const high = rank(draws, 97.5);
	const label = field === "turns" ? "time" : "peak";
	assert.ok(line.includes(`${label}=${point.toFixed(1)}% CI=[${low.toFixed(1)}, ${high.toFixed(1)}]%`), line);
	return { point, low, high };
}

function audit(folder, expected) {
	const raw = gunzipSync(read(`${folder}/measurements.json.gz`));
	assert.equal(sha(raw), expected);
	const { identity, rows, variants, orders, rounds, coldRounds, warmups } = JSON.parse(raw);
	const lines = read(`${folder}/summary.txt`).toString().split("\n");
	const paired = folder === "paired" || folder === "nuc";
	assert.deepEqual(variants, paired ? ["ts", "seed"] : ["ts", "fold", "seed", "worker"]);
	assert.deepEqual([rounds, coldRounds, warmups], [paired ? 4800 : 1200, 100, 400]);
	assert.equal(identity.table, sha(table));
	assert.ok(table.toString().startsWith(`T1 ${identity.policy}\n`));
	assert.equal(identity.trace, sha(corpus));
	assert.deepEqual(Object.keys(rows).sort(), Object.keys(traces).sort());
	const cycle = orders.flat();
	for (const order of orders) assert.deepEqual([...order].sort(), [...variants.keys()]);
	assert.equal(warmups % orders.length, 0);
	assert.equal(rounds % orders.length, 0);
	const following = variants.map((_, i) => cycle.filter((v, j) => v === i && cycle.at(j - 1) === variants.length - 1).length);
	if (folder === "initial") assert.deepEqual(following, [1, 1, 2, 0]);
	else if (paired) assert.deepEqual(orders, [[0, 1], [1, 0]]);
	else {
		assert.deepEqual(following, [5, 5, 5, 1]);
		for (const before of variants.keys()) {
			for (const after of variants.keys()) {
				assert.equal(orders.filter((order, j) => orders.at(j - 1).at(-1) === before && order[0] === after).length, 1);
			}
		}
	}
	if (!paired) {
		console.log(`${folder}: warm conversations following worker per scenario (ts/fold/seed):`,
			following.slice(0, 3).map((n) => n * rounds / orders.length));
		const text = [[], []];
		for (const [j, group] of rows.text.warm.entries()) {
			const pos = (j % orders.length) * variants.length + orders[j % orders.length].indexOf(2);
			text[cycle.at(pos - 1) === 3 ? 0 : 1].push(group[2].firstText);
		}
		console.log(`${folder}: built time to first text, after worker vs other (median/p95 µs): ${pair(text[0])} vs ${pair(text[1])}`);
	}
	let turns = 0;
	const gates = variants.map(() => []);
	for (const [name, { warm, cold }] of Object.entries(rows)) {
		const size = traces[name].trace.filter((e) => e.type === "request").length;
		assert.equal(warm.length, rounds);
		assert.equal(cold?.length, primary.includes(name) ? coldRounds : undefined);
		for (const group of warm.concat(cold ?? [])) {
			assert.equal(group.length, variants.length);
			for (const trial of group) {
				assert.equal(trial.turns.length, size);
				assert.ok(trial.turns.every((n) => Number.isFinite(n) && n > 0));
				assert.ok(Math.abs(trial.turns.reduce((sum, t) => sum + t, 0) - trial.total) < 0.004);
			}
		}
		turns += size * rounds * variants.length;
		const times = variants.map((_, i) => pair(warm.flatMap((g) => g[i].turns)));
		if (!cold) {
			assert.ok(lines.includes(`${name} warm only: ${variants.map((v, i) => `${v}=${times[i]}`).join(" ")}`));
			continue;
		}
		for (const group of cold) {
			assert.ok(group.every((t) => t.peakKiB > 0 && Number.isFinite(t.peakKiB)));
			if (!paired) assert.equal(group[3].peakKiB, group[3].hostKiB + group[3].workerKiB);
		}
		for (const i of variants.keys()) {
			const line = lines.find((s) => s.startsWith(`${name} ${variants[i]} turn=`));
			assert.ok(line.includes(`turn=${times[i]} total=${pair(warm.map((g) => g[i].total))}`));
			const [label, key] = name === "cancel" ? ["cancel", "cancel"] : ["first", "firstText"];
			assert.ok(line.includes(` ${label}=${pair(warm.map((g) => g[i][key]))}`));
			assert.ok(line.includes(`peak=${pair(cold.map((g) => g[i].peakKiB))}`));
			assert.ok(line.includes(`coldReady=${pair(cold.map((g) => g[i].readyMs))}`));
			assert.ok(line.includes(`coldEnd=${pair(cold.map((g) => g[i].endMs))}`));
			if (!i) continue;
			const time = checkMetric(warm, i, "turns", line);
			const peak = checkMetric(cold, i, "peakKiB", line);
			const gate = Math.max(time.high, peak.high) <= 10 ? "within" :
				Math.max(time.low, peak.low) > 10 ? "over" : "inconclusive";
			assert.ok(line.endsWith(`10% gate: ${gate}`));
			gates[i].push(gate);
			if (variants[i] === "seed") console.log(folder, name, `p95 time ${time.point.toFixed(2)}%, peak ${peak.point.toFixed(2)}%, ${gate}`);
		}
	}
	const results = gates.slice(1).map((labels, i) => {
		assert.equal(labels.length, primary.length);
		return `${variants[i + 1]} ${labels.filter((v) => v === "within").length}/${labels.length}`;
	});
	console.log(`PASS ${folder}: ${turns} warm turns, ${primary.length * results.length * 2} intervals. Within both limits: ${results.join(", ")}`);
}

audit("initial", "42534bdd6bffdf08d17f15f542e646aed2a11894e656832fba901a2c435a25a1");
audit("paired", "b166ef00e2155ed7f6efc660b0d435872e97b2d55a991dffdbbf1834f8be8a75");
audit("balanced", "a4517e8edaa00fe280a6ba2c29d399c99f66e7a5917df2801d34c057a38b3229");
audit("nuc", "4c04e5b4427458bb5e13e1000a8e99fa7a922e42d8f71d9db525cbd0eb8e7534");
