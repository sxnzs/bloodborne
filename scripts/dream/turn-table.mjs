// Bind a data-only table to the exact checked-in policy before admitting any turn.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { boundedFrames } from "./turn-frames.mjs";

export const turnSource = fileURLToPath(new URL("../../packages/agent/blood/turn.blood", import.meta.url));
export const turnTable = fileURLToPath(new URL("../../.artifacts/dream/turn.table", import.meta.url));

export function tableHeader(policy) {
	return `T1 ${createHash("sha256").update(policy).digest("hex")}`;
}

const entryCount = 14 + 18 + 30;

// Canonical order catches duplicate and missing keys before a Map can collapse them.
export function checkedTable(text, policy) {
	// Header, entries, final newline and one extra slot to detect trailing data.
	const lines = text.split("\n", entryCount + 3);
	if (lines.shift() !== tableHeader(policy)) throw new Error("Stale or incompatible turn table");
	if (lines.pop() !== "" || lines.length !== entryCount) throw new Error("Invalid turn table length");
	const answers = new Map();
	let i = 0;
	for (const [frame, expected] of boundedFrames()) {
		const [key, verdict, extra] = lines[i++].split(" ", 3);
		if (key !== frame || verdict !== expected || extra !== undefined) throw new Error(`Invalid turn table entry for ${frame}`);
		answers.set(key, `${verdict}\n`);
	}
	if (answers.size !== lines.length) throw new Error("Incomplete turn table");
	return (frame) => {
		const answer = answers.get(frame);
		if (!answer) throw new Error("Unknown turn frame");
		return answer;
	};
}
