// Bind a data-only table to the exact checked-in policy before admitting any turn.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { agentFrames, boundedFrames } from "./turn-frames.mjs";

export const turnSource = fileURLToPath(new URL("../../packages/agent/blood/turn.blood", import.meta.url));
export const turnTable = fileURLToPath(new URL("../../.artifacts/dream/turn.table", import.meta.url));

export const turnSpec = { tag: "T1", source: turnSource, table: turnTable, frames: boundedFrames, entryCount: 62 };
export const agentSpec = {
	tag: "A1",
	source: fileURLToPath(new URL("../../packages/agent/blood/agent.blood", import.meta.url)),
	table: fileURLToPath(new URL("../../.artifacts/dream/agent.table", import.meta.url)),
	frames: agentFrames,
	entryCount: 20,
};

export function tableHeader(policy, spec = turnSpec) {
	return `${spec.tag} ${createHash("sha256").update(policy).digest("hex")}`;
}

// Canonical order catches duplicate and missing keys before a Map can collapse them.
export function checkedTable(text, policy, spec = turnSpec) {
	const { entryCount } = spec;
	// Header, entries, final newline and one extra slot to detect trailing data.
	const lines = text.split("\n", entryCount + 3);
	if (lines.shift() !== tableHeader(policy, spec)) throw new Error("Stale or incompatible turn table");
	if (lines.pop() !== "" || lines.length !== entryCount) throw new Error("Invalid turn table length");
	const answers = new Map();
	let i = 0;
	for (const [frame, expected] of spec.frames()) {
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
