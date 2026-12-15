import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { metrics, record, summarize } from "./agent-metrics.mjs";

const usage = { input: 5, cacheRead: 10, cacheWrite: 2, output: 3, reasoning: 1, totalTokens: 20, cost: { total: 0.25 } };
const assistant = { role: "assistant", model: "test", provider: "local", usage, durationMs: 40, stopReason: "stop" };

test("failed attempts count towards cost, reasoning is already in output", () => {
	const row = { ...metrics(), wallMs: 80, passed: true };
	record(row, assistant);
	assert.equal(row.firstPrompt, 17);
	assert.equal(row.output, 3);
	const failed = { ...row, passed: false, wallMs: 120 };
	const summary = summarize([row, failed]);
	assert.equal(summary.median_wallMs, 100);
	assert.equal(summary.tokensPerSolve, 40);
	assert.equal(summary.estimatedUsdPerSolve, 0.5);
	assert.equal(summarize([failed]).tokensPerSolve, null);
	assert.equal(summarize([]).median_wallMs, null);
	const aborted = metrics();
	record(aborted, { role: "assistant", stopReason: "aborted" });
	assert.equal(aborted.errors, 1);
	assert.equal(aborted.firstPrompt, null);
});

test("audit includes compaction and nested usage, counts UTF-8 repeats and omits text", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "audit-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const path = join(dir, "test.jsonl");
	const read = { role: "toolResult", toolName: "read", content: [{ type: "text", text: "privateλ" }] };
	const entries = [
		{ type: "session", version: 3, id: "test" },
		{ type: "message", message: assistant },
		{ type: "message", message: read },
		{ type: "message", message: { ...read, usage } },
		{ type: "compaction", usage },
	];
	writeFileSync(path, entries.map((e) => JSON.stringify(e)).join("\n"));
	const output = execFileSync(process.execPath, ["scripts/audit-sessions.mjs", path], { encoding: "utf8" });
	assert(!output.includes("private"));
	const audit = JSON.parse(output);
	assert.equal(audit.totalTokens, 60);
	assert.equal(audit.turns, 1);
	assert.deepEqual(audit.repeatedReads, { calls: 1, bytes: 9 });
});

for (const file of ["results.json", "compact.json", "compact-example.json"]) {
	test(`${file}: summaries reproduce from complete pairs in alternating order`, () => {
		const { rows, config, summary } = JSON.parse(readFileSync(`artifacts/verify/agent-baseline/${file}`, "utf8"));
		const arms = ["pi", "bloodborne"];
		for (const arm of arms) {
			assert.deepEqual(summarize(rows.filter((r) => r.arm === arm)), summary[arm]);
		}
		assert.equal(config.rounds, file === "results.json" ? 2 : 1);
		assert.equal(rows.length, config.rounds * 6);
		for (let round = 0; round < config.rounds; round++) {
			for (const [index, task] of ["count", "trace", "fix"].entries()) {
				const pair = rows.filter((r) => r.round === round && r.task === task);
				assert.deepEqual(pair.map((r) => r.arm), (round + index) % 2 ? [...arms].reverse() : arms);
			}
		}
	});
}
