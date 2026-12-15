// T1's closed input alphabet and the host's independent admission rules. No Pi build required.

export function* fixedFrames() {
	for (const tag of ["s", "t", "l", "a", "e", "p", "d"]) {
		for (const calls of [0, 1]) {
			yield [`T1R${tag}${calls}`, "ae".includes(tag) ? "halt" : !calls ? "finish" : tag === "l" ? "truncate" : "dispatch"];
		}
	}
	for (const more of [0, 1]) {
		yield [`T1Fe${more}--`, "end"];
		for (const hook of ["c", "n"]) {
			const prefix = `T1F${hook}${more}`;
			yield [`${prefix}--`, "steering"];
			yield [`${prefix}1-`, "next"];
			yield [`${prefix}0-`, more ? "next" : "followup"];
			if (!more) {
				yield [`${prefix}01`, "next"];
				yield [`${prefix}00`, hook === "c" ? "next" : "end"];
			}
		}
	}
}

// Independent admission rules for the agent's additional scheduling decisions.
export function* agentFrames() {
	for (const a of [0, 1]) {
		yield [`A1P${a}`, a ? "keep" : "steering"];
		for (const pending of ["a", "c", "d"]) {
			yield [`A1D${pending}${a}`, !a && pending !== "d" ? "keep" : pending === "a" ? "insert" : "replace"];
		}
		for (const b of [0, 1]) {
			yield [`A1X${a}${b}`, a || b ? "sequential" : "parallel"];
			for (const c of [0, 1]) {
				yield [`A1R${a}${b}${c}`, !a ? "context" : b ? "steering" : c ? "followup" : "reject"];
			}
		}
	}
}

// A 64-entry budget fits all 32 fixed observations plus all 30 groups of one to four flags.
export function* boundedFrames() {
	yield* fixedFrames();
	for (let width = 1; width <= 4; width++) {
		for (let bits = 0; bits < 2 ** width; bits++) {
			const flags = bits.toString(2).padStart(width, "0");
			yield [`T1B${flags}`, flags.includes("0") ? "more" : "settled"];
		}
	}
}
