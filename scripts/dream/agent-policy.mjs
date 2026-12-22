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
const reasonIndex = Object.fromEntries(Object.keys(reasons).map((reason, index) => [reason, index]));
const pendingTags = { absent: 0, clean: 1, dirty: 2 };
const bit = (value) => value ? "1" : "0";
const observe = (value) => value === undefined ? "-" : bit(value);
const observationIndex = (value) => value === undefined ? 0 : value ? 2 : 1;
const hookTag = (hook) => hook === "continue" ? "c" : hook === "end" ? "e" : "n";
const hookIndex = { e: 0, c: 1, n: 2 };

export function loadAgentPolicy() {
	const turn = load(turnSpec);
	const agent = load(agentSpec);
	const reasonTags = Object.values(reasons);
	const responses = reasonTags.map((tag) => [
		"T1R" + tag + "0", "T1R" + tag + "1",
	].map(turn));
	const more = [undefined];
	for (let width = 1; width <= 4; width++) {
		const row = [];
		for (let value = 0; value < 1 << width; value++) {
			row.push(turn(`T1B${value.toString(2).padStart(width, "0")}`) === "more");
		}
		more.push(row);
	}
	const schedule = new Array(54);
	for (const tag of ["e", "c", "n"]) {
		for (const remaining of [false, true]) {
			for (const steering of [undefined, false, true]) {
				for (const followUp of [undefined, false, true]) {
					const valid =
						tag === "e"
							? steering === undefined && followUp === undefined
							: steering === false
								? !remaining || followUp === undefined
								: followUp === undefined;
					if (!valid) continue;
					const key = `T1F${tag}${bit(remaining)}${observe(steering)}${observe(followUp)}`;
					const index = ((hookIndex[tag] * 2 + Number(remaining)) * 3 + observationIndex(steering)) * 3 +
						observationIndex(followUp);
					schedule[index] = turn(key);
				}
			}
		}
	}
	const repoll = [agent("A1P0") === "steering", agent("A1P1") === "steering"];
	const execution = [false, true].flatMap((global) =>
		[false, true].map((tool) => agent(`A1X${bit(global)}${bit(tool)}`)),
	);
	const declaration = [
		[agent("A1Da0"), agent("A1Da1")],
		[agent("A1Dc0"), agent("A1Dc1")],
		[agent("A1Dd0"), agent("A1Dd1")],
	];
	const resume = [false, true].flatMap((assistant) =>
		[false, true].flatMap((steer) =>
			[false, true].map((follow) => agent(`A1R${bit(assistant)}${bit(steer)}${bit(follow)}`)),
		),
	);
	return {
		response: (reason, calls) => responses[reasonIndex[reason]][Number(calls)],
		more(finalized, callCount) {
			// Fold each full group into one flag. A truncated call has no finalized outcome
			// and contributes a zero. Never split or reorder the actual tool batch.
			if (callCount === 0) throw new Error("Unknown turn frame");
			let flags = 0;
			let width = 0;
			for (let i = 0; i < callCount; i++) {
				if (width === 4) {
					flags = more[width][flags] ? 0 : 1;
					width = 1;
				}
				flags = (flags << 1) | Number(finalized[i]?.result.terminate === true);
				width++;
			}
			return more[width][flags];
		},
		schedule(hook, remaining, steering, followUp) {
			const index = ((hookIndex[hookTag(hook)] * 2 + Number(remaining)) * 3 +
				observationIndex(steering)) * 3 +
				observationIndex(followUp);
			const verdict = schedule[index];
			if (verdict === undefined) throw new Error("Unknown turn frame");
			return verdict;
		},
		repoll: (pending) => repoll[Number(pending)],
		execution: (global, tool) => execution[Number(global) * 2 + Number(tool)],
		declaration: (pending, changed) => declaration[pendingTags[pending]][Number(changed)],
		resume: (assistant, steer, follow) =>
			resume[(Number(assistant) << 2) | (Number(steer) << 1) | Number(follow)],
	};
}
