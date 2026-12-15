// Offline accounting for explicitly selected Pi session files. No prompt or path output.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { addUsage, metrics, record } from "./agent-metrics.mjs";

const paths = process.argv.slice(2);
assert(paths.length, "Pass one or more Pi v3 .jsonl session files");
const ids = new Set();
const stats = metrics();
const models = Object.create(null);
const declared = { blood: 0, blood_scout: 0 };
const repeatedReads = { calls: 0, bytes: 0 };
const overhead = { entries: 0, tokens: 0 };
let userMessages = 0;
for (const path of paths) {
	const [header, ...entries] = readFileSync(path, "utf8")
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line));
	assert(header?.type === "session" && header.version === 3 && !header.parentSession, "Expected non-fork Pi v3 sessions");
	assert(!ids.has(header.id), "Duplicate session");
	ids.add(header.id);
	const seen = new Set();
	const tools = new Set();
	for (const entry of entries) {
		if (entry.usage) {
			addUsage(stats, entry.usage);
			overhead.entries++;
			overhead.tokens += entry.usage.totalTokens;
		}
		if (entry.type !== "message") continue;
		const m = entry.message;
		record(stats, m);
		if (m.role === "system") for (const tool of m.toolsAdded ?? []) tools.add(tool.name);
		if (m.role === "user") userMessages++;
		if (m.role === "assistant") {
			const name = `${m.provider}/${m.model}`;
			models[name] = (models[name] ?? 0) + 1;
		}
		if (m.role !== "toolResult" || m.toolName !== "read" || m.isError) continue;
		const text = m.content.filter((p) => p.type === "text").map((p) => p.text).join("");
		if (!text) continue;
		const hash = createHash("sha256").update(text).digest("hex");
		if (seen.has(hash)) {
			repeatedReads.calls++;
			repeatedReads.bytes += Buffer.byteLength(text);
		}
		seen.add(hash);
	}
	for (const name of Object.keys(declared)) if (tools.has(name)) declared[name]++;
}
// No single initial prompt size makes sense across multiple sessions.
const { firstPrompt, ...totals } = stats;
console.log(JSON.stringify({ sessions: ids.size, declared, models, userMessages, repeatedReads, overhead, ...totals }, null, 2));
