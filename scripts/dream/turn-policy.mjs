// In-process comparison engines and the common four-flag reduction.
import { boundedFrames, fixedFrames } from "./turn-frames.mjs";
import { batchVerdict } from "./turn-loop.mjs";

export function precompute(decide, entries = fixedFrames()) {
	const table = new Map();
	for (const [frame, expected] of entries) {
		const verdict = decide(frame);
		if (verdict !== `${expected}\n`) throw new Error(`Wrong Blood verdict for ${frame}`);
		table.set(frame, verdict);
	}
	return (frame) => {
		const verdict = table.get(frame);
		if (!verdict && frame.startsWith("T1B")) return decide(frame);
		if (!verdict) throw new Error(`Unknown turn frame: ${frame}`);
		return verdict;
	};
}

// Keep the same table budget, reducing longer valid frames with the same all-settled rule.
export function folded(decide) {
	return grouped(precompute(decide, boundedFrames()));
}

export function grouped(lookup) {
	return (frame) => {
		if (typeof frame !== "string") throw new Error("Unknown turn frame");
		if (frame.startsWith("T1B") && frame.length > 7 && frame.length <= 35) {
			return batchVerdict(lookup, frame.slice(3), 4);
		}
		return lookup(frame);
	};
}
