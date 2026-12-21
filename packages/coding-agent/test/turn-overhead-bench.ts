/**
 * Turn overhead benchmark: time the host adds around a provider call.
 *
 * The faux provider answers instantly, so a prompt's wall time is Pi's own work: request
 * transforms, branch scans, compaction checks and persistence. Sessions are seeded with
 * `ENTRIES` messages to show how that work scales with history.
 *
 * Scenarios per size:
 * - prompt: one full `session.prompt()` with no extensions (p50/p95/p99 wall time).
 * - emitContext: `ExtensionRunner.emitContext` alone, with no context handlers registered.
 * - churn: heap allocated per prompt (sampled around the measured loop, after GC).
 *
 * Run from packages/coding-agent:
 *   node --expose-gc --import ./src/experimental/source-resolver.ts test/turn-overhead-bench.ts \
 *     [--save FILE] [--compare FILE]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { SessionManager } from "../src/core/session-manager.ts";
import { createHarness } from "./suite/harness.ts";

const { values } = parseArgs({ options: { save: { type: "string" }, compare: { type: "string" } } });
const ENTRIES = [1_000, 10_000];
const WARMUP = 10;
const PROMPTS = 60;
const CONTEXT_CALLS = 200;
const gc = (globalThis as { gc?: () => void }).gc;

type Stats = { p50: number; p95: number; p99: number; max: number };
type Result = Record<string, { promptMs: Stats; emitContextMs: Stats; churnKbPerPrompt: number }>;

const result: Result = {};
for (const entries of ENTRIES) result[`entries_${entries}`] = await measure(entries);

const report: Record<string, unknown> = { node: process.version, result };
if (values.compare) report.compare = compare(JSON.parse(readFileSync(values.compare, "utf8")).result, result);
if (values.save) writeFileSync(values.save, `${JSON.stringify(report, null, "\t")}\n`);
console.log(JSON.stringify(report, null, 2));

async function measure(entries: number): Promise<Result[string]> {
	const sessionManager = SessionManager.inMemory();
	const usage = { input: 10, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 20 };
	const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
	for (let i = 0; i < entries; i++) {
		const text = `history ${i} ${"x".repeat(200)}`;
		if (i % 2 === 0) {
			sessionManager.appendMessage({ role: "user", content: [{ type: "text", text }], timestamp: i });
		} else {
			sessionManager.appendMessage({
				role: "assistant",
				content: [{ type: "text", text }],
				api: "faux",
				provider: "faux",
				model: "faux-1",
				usage: { ...usage, cost },
				stopReason: "stop",
				timestamp: i,
			});
		}
	}
	const harness = await createHarness({ sessionManager, models: [{ id: "faux-1", contextWindow: 100_000_000 }] });
	try {
		const { session } = harness;
		// The harness does not load an existing session into agent state; a resume would.
		session.agent.state.messages = sessionManager.buildSessionContext().messages;
		const prompt = async () => {
			harness.appendResponses([fauxAssistantMessage("ok")]);
			const start = performance.now();
			await session.prompt("next");
			return performance.now() - start;
		};
		for (let i = 0; i < WARMUP; i++) await prompt();
		gc?.();
		const heapBefore = process.memoryUsage().heapUsed;
		const promptTimes: number[] = [];
		for (let i = 0; i < PROMPTS; i++) promptTimes.push(await prompt());
		const churnKbPerPrompt = Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024 / PROMPTS);

		const runner = session.extensionRunner;
		const messages = session.messages;
		const contextTimes: number[] = [];
		for (let i = 0; i < CONTEXT_CALLS; i++) {
			const start = performance.now();
			await runner.emitContext(messages);
			contextTimes.push(performance.now() - start);
		}
		return { promptMs: stats(promptTimes), emitContextMs: stats(contextTimes), churnKbPerPrompt };
	} finally {
		harness.cleanup();
	}
}

function stats(samples: number[]): Stats {
	const sorted = samples.slice().sort((a, b) => a - b);
	const at = (q: number) => Number(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))].toFixed(3));
	return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

function compare(before: Result, after: Result) {
	const pct = (a: number, b: number) => (a === 0 ? `${a} -> ${b}` : `${(((b - a) / a) * 100).toFixed(1)}%`);
	return Object.fromEntries(
		Object.keys(after)
			.filter((key) => before[key])
			.map((key) => [
				key,
				{
					promptP50: pct(before[key].promptMs.p50, after[key].promptMs.p50),
					promptP99: pct(before[key].promptMs.p99, after[key].promptMs.p99),
					emitContextP50: pct(before[key].emitContextMs.p50, after[key].emitContextMs.p50),
				},
			]),
	);
}
