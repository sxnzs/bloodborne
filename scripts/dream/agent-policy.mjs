// Checkout-only adapter. Admit both complete native tables before installing any decisions.
import { readFileSync } from "node:fs";
import { agentSpec, checkedTable, turnSpec } from "./turn-table.mjs";

function load(spec) {
	try {
		const lookup = checkedTable(readFileSync(spec.table, "utf8"), readFileSync(spec.source), spec);
		return (frame) => lookup(frame).slice(0, -1);
	} catch (cause) {
		throw new Error(`Cannot load ${spec.table}. Run npm run build:bloodborne.`, { cause });
	}
}

const reasons = { stop: "s", toolUse: "t", length: "l", aborted: "a", error: "e", pending: "p", deferred: "d" };
const pendingTags = { absent: "a", clean: "c", dirty: "d" };
const bit = (value) => value ? "1" : "0";
const observation = (value) => value === undefined ? "-" : bit(value);

export function loadAgentPolicy() {
	const turn = load(turnSpec);
	const agent = load(agentSpec);
	return {
		response: (reason, calls) => turn(`T1R${reasons[reason]}${bit(calls)}`),
		more(finalized, callCount) {
			// Fold each full group into one flag. A truncated call has no finalized outcome
			// and contributes a zero. Never split or reorder the actual tool batch.
			let flags = "";
			for (let i = 0; i < callCount; i++) {
				if (flags.length === 4) flags = bit(turn(`T1B${flags}`) === "settled");
				flags += bit(finalized[i]?.result.terminate === true);
			}
			return turn(`T1B${flags}`) === "more";
		},
		schedule(hook, more, steering, followUp) {
			const tag = hook === "continue" ? "c" : hook === "end" ? "e" : "n";
			return turn(`T1F${tag}${bit(more)}${observation(steering)}${observation(followUp)}`);
		},
		repoll: (pending) => agent(`A1P${bit(pending)}`) === "steering",
		execution: (global, tool) => agent(`A1X${bit(global)}${bit(tool)}`),
		declaration: (pending, changed) => agent(`A1D${pendingTags[pending]}${bit(changed)}`),
		resume: (assistant, steer, follow) => agent(`A1R${bit(assistant)}${bit(steer)}${bit(follow)}`),
	};
}
