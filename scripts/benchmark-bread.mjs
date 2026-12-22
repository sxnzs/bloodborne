// Offline paired read-tool timings. No profile, model, policy table, or user files.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getBloodReader, installBloodReader } from "../packages/coding-agent/dist/core/blood-native.js";
import { createReadTool } from "../packages/coding-agent/dist/core/tools/read.js";

delete process.env.BLOODBORNE_BREAD;
assert.equal(getBloodReader(), undefined, "Run without a reader preload");
const library = createRequire(import.meta.url)("../.artifacts/dream/bread.node");
const cwd = await mkdtemp(join(tmpdir(), "bloodborne-bench-"));
const tool = createReadTool(cwd);
const row = "123456789abcdef\n";
const fixtures = [
	["4 KiB range", row.repeat(256), 42, 20],
	["50 KiB range", row.repeat(3200), 2048, 20],
	["50 KiB full", "λ".repeat(25600), 1, undefined],
	["50 KiB dense", "\n".repeat(51200), 40000, 20],
];

function stats(samples) {
	samples.sort((a, b) => a - b);
	const mid = samples.length / 2;
	return {
		median: ((samples[mid - 1] + samples[mid]) / 2).toFixed(3),
		p95: samples[Math.ceil(samples.length * 0.95) - 1].toFixed(3),
	};
}

async function pair(name, text, offset, limit) {
	const input = { path: "fixture.txt", offset, limit };
	await writeFile(join(cwd, input.path), text);
	const expected = text.split("\n").slice(offset - 1, limit === undefined ? undefined : offset - 1 + limit).join("\n");
	const samples = [[], []];
	for (let round = -12; round < 120; round++) {
		const results = [];
		for (const mode of round % 2 ? [1, 0] : [0, 1]) {
			process.env.BLOODBORNE = String(mode);
			const start = performance.now();
			results[mode] = await tool.execute("measure", input);
			const ms = performance.now() - start;
			if (round >= 0) samples[mode].push(ms);
		}
		assert.deepEqual(results[0].content, results[1].content);
		assert.deepEqual(results[0].details, results[1].details);
		assert.equal(results[1].structuredContent, expected);
	}
	const [pi, native] = samples.map(stats);
	console.log(`${name}: Pi ${pi.median}/${pi.p95} ms, Blood ${native.median}/${native.p95} ms`);
}

try {
	console.log(`${process.version} ${process.platform}/${process.arch}, median/p95, 120 warm reads per variant, alternating order`);
	process.env.BLOODBORNE_BREAD = resolve(".artifacts/dream/bread");
	console.log("Executable vs Pi");
	for (const fixture of fixtures) await pair(...fixture);
	installBloodReader(library);
	process.env.BLOODBORNE_BREAD = join(cwd, "missing");
	console.log("In-process vs Pi");
	for (const fixture of fixtures) await pair(...fixture);
} finally {
	await rm(cwd, { recursive: true, force: true });
}
