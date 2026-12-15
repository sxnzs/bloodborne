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

test("archived summaries reproduce from complete, order-balanced pairs", () => {
	const { rows, config, summary } = JSON.parse(readFileSync("artifacts/verify/agent-baseline/results.json", "utf8"));
	for (const arm of ["pi", "bloodborne"]) {
		assert.deepEqual(summarize(rows.filter((r) => r.arm === arm)), summary[arm]);
	}
	for (const task of ["count", "trace", "fix"]) {
		const runs = rows.filter((r) => r.task === task);
		assert.equal(runs.length, config.rounds * 2);
		assert.deepEqual(runs.map((r) => r.round), [0, 0, 1, 1]);
		assert.notEqual(runs[0].arm, runs[1].arm);
		assert.equal(runs[1].arm, runs[2].arm);
		assert.equal(runs[0].arm, runs[3].arm);
	}
});
