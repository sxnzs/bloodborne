// Exercise the actual checkout entry point with child processes and code generation disabled.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { decideTurn, runTableLoop } from "./dream/turn-built.mjs";
import { conversations, converse, runTypeScript } from "./dream/turn-fixtures.mjs";
import { runBloodLoop } from "./dream/turn-loop.mjs";
import { checkedTable, turnSource, turnTable } from "./dream/turn-table.mjs";

const text = readFileSync(turnTable, "utf8");
const policy = readFileSync(turnSource);
const lines = text.trimEnd().split("\n");
const rows = lines.slice(1).map((line) => line.split(" "));
assert.deepEqual(["R", "F", "B"].map((tag) => rows.filter(([frame]) => frame[2] === tag).length), [14, 18, 30]);
assert.equal(new Set(rows.map(([frame]) => frame)).size, 62);
const verdicts = new Set(rows.map(([, answer]) => answer));
assert.equal(verdicts.size, 10);
let corrupt = 0;
for (const [i, [frame, answer]] of rows.entries()) {
	assert.equal(decideTurn(frame), `${answer}\n`);
	for (const wrong of verdicts) {
		if (wrong === answer) continue;
		const changed = lines.with(i + 1, `${frame} ${wrong}`);
		assert.throws(() => checkedTable(`${changed.join("\n")}\n`, policy), /Invalid turn table entry/);
		corrupt++;
	}
}
assert.throws(() => checkedTable(text, Buffer.concat([policy, Buffer.from("\n")])), /Stale/);
for (const invalid of [
	"", text.replace(/^T1/, "T2"), text.slice(0, -1), text.slice(0, -12), `${text}\n`, `${text}${lines[1]}\n`,
	text.replace(lines[1], lines[2]), text.replace(`${lines[1]}\n${lines[2]}`, `${lines[2]}\n${lines[1]}`),
	text.replace("T1Rt1", "T1Rx1"), text.replace("dispatch", "dispatch\r"), text.replace("next", "next\0"),
]) assert.throws(() => checkedTable(invalid, policy), /turn table/);
console.log(`PASS ${rows.length} built entries, ${corrupt} wrong verdicts rejected, stale policy, damaged and duplicate rows rejected`);

let queues = 0;
for (const hook of "encax01-") for (const more of "encax01-") {
	for (const steer of "encax01-") for (const follow of "encax01-") {
		const frame = `T1F${hook}${more}${steer}${follow}`;
		if (/^T1F(?:e[01]--|[cn](?:[01][01-]-|00[01]))$/.test(frame)) {
			decideTurn(frame);
			queues++;
		} else assert.throws(() => decideTurn(frame), /Unknown turn frame/);
	}
}
assert.equal(queues, 18);
for (const frame of [null, ["T1B1"], Object("T1B11111"), "", "T1B", "T1Rs0\n", "T1Rλ0", "T1F", "T1Fn000\0", `T1B${"1".repeat(33)}`]) {
	assert.throws(() => decideTurn(frame), /Unknown turn frame/);
}
let batches = 0;
for (let width = 1; width <= 32; width++) {
	const ones = "1".repeat(width);
	assert.equal(decideTurn(`T1B${ones}`), "settled\n");
	batches++;
	for (let i = 0; i < width; i++) {
		// A leading zero must not hide a bad byte in a later group.
		assert.throws(() => decideTurn(`T1B${"0".repeat(i)}x${ones.slice(i + 1)}`), /Unknown turn frame/);
	}
	if (width <= 16) {
		for (let n = 0; n < 2 ** width - 1; n++) {
			assert.equal(decideTurn(`T1B${n.toString(2).padStart(width, "0")}`), "more\n");
			batches++;
		}
	} else {
		for (let i = 0; i < width; i++) for (let j = i; j < width; j++) {
			const flags = [...ones].with(i, "0").with(j, "0");
			assert.equal(decideTurn(`T1B${flags.join("")}`), "more\n");
			batches++;
		}
	}
}
console.log(`PASS ${queues} of 4096 queue combinations admitted, ${batches} batches, 528 invalid flag positions rejected`);

// Identical events alone cannot detect a swapped frame when both keys return the same verdict.
// Replay with promise replies as well, so this check needs no native worker.
const traces = {};
let records = 0;
try {
	mock.method(Date, "now", () => 1000);
	mock.method(performance, "now", () => 1);
	for (const scenario of conversations) {
		const expected = [];
		await converse(scenario, runTypeScript, (event) => expected.push(structuredClone(event)));
		const decisions = [];
		const deferred = runBloodLoop.bind(null, async (frame) => {
			const answer = decideTurn(frame);
			decisions.push({ frame, answer });
			return answer;
		});
		for (const run of [runTableLoop, deferred]) {
			let i = 0;
			await converse(scenario, run, (event) => {
				assert.deepEqual(structuredClone(event), expected[i], `${scenario.name}: event ${i}`);
				i++;
			});
			assert.equal(i, expected.length);
		}
		traces[scenario.name] = { decisions, trace: expected };
		records += expected.length;
	}
} finally {
	mock.restoreAll();
}
assert.deepEqual([conversations.length, records], [31, 3392]);
console.log(`PASS built loop vs Pi with sync and async verdicts: ${conversations.length} conversations, ${records} observations each`);
const digest = createHash("sha256").update(JSON.stringify(traces)).digest("hex");
assert.equal(digest, "334362be79477c5bbf726e1edccfcceba57561567cf94157aa7e42cb623d8970", "Frozen conversation corpus changed");
console.log(`PASS frozen conversation and decision export: ${digest}`);
