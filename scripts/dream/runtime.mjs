import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

export const source = fileURLToPath(new URL("../../packages/agent/blood/dream.blood", import.meta.url));
export const recoverySource = fileURLToPath(new URL("../../packages/agent/blood/recover.blood", import.meta.url));
export const compiler = process.env.DREAM_BLOODC ?? fileURLToPath(new URL("../../compiler/target/release/bloodc", import.meta.url));
if (!isAbsolute(compiler)) throw new Error("Expected an absolute compiler path");

export function digest(data) {
	return createHash("sha256").update(data).digest("hex");
}

export function invoke(binary, args, input, options = {}) {
	const result = spawnSync(binary, args, { input, encoding: "utf8", timeout: 5000, maxBuffer: 4096, ...options });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`${binary}: ${result.signal ?? result.status} ${result.stderr}`);
	return result.stdout;
}

// The order is the wire format for the bounded plan. Check every edge before admitting it.
export const edges = new Map([
	["start", "inspect"],
	["unique", "preview"],
	["approved", "edit"],
	["pending", "reconcile"],
	["present", "verify"],
	["unchanged", "unknown"],
	["different", "conflict"],
	["checked", "done"],
	["readonly", "ready"],
	["denied", "blocked"],
	["ambiguous", "reject"],
	["failed", "failed"],
]);

export function checkedPlan(frame) {
	const actions = frame.split("\n");
	if (actions.pop() !== "" || actions.length !== edges.size) throw new Error("Invalid plan length");
	const table = new Map();
	for (const [state, allowed] of edges) {
		const action = actions.shift();
		if (action !== allowed) throw new Error(`Invalid plan action at ${state}`);
		table.set(state, action);
	}
	return table;
}

// The order is the wire format for the recovery decision. Unknown fields or decisions fail closed.
export const recoveryFields = [
	"grant",
	"resume",
	"previewOnly",
	"intentBefore",
	"intentAfter",
	"receiptBefore",
	"receiptAfter",
	"current",
	"proposed",
	"wrote",
	"verified",
];

export const decisions = new Set([
	"inspect",
	"preview",
	"edit",
	"reconcile",
	"verify",
	"ready",
	"blocked",
	"reject",
	"unknown",
	"conflict",
	"invalid",
	"mismatch",
	"done",
	"failed",
]);

export function recoveryRecord(facts) {
	const lines = recoveryFields.map((name) => {
		const value = facts[name];
		if (typeof value !== "string" || value.length > 128 || !value.isWellFormed() || /[\n\r\0]/.test(value))
			throw new Error(`Invalid recovery field: ${name}`);
		return value;
	});
	return `RECOVER1\n${lines.join("\n")}\n`;
}

export function checkedDecision(output) {
	const action = output.endsWith("\n") ? output.slice(0, -1) : "";
	if (!decisions.has(action) || output !== `${action}\n`) throw new Error(`Invalid recovery decision: ${JSON.stringify(output)}`);
	return action;
}

export function recoveryRuntime(path) {
	if (!isAbsolute(path)) throw new Error("Expected an absolute recovery path");
	return {
		next(facts) {
			return checkedDecision(invoke(path, [], recoveryRecord(facts), { env: {} }));
		},
	};
}

export function runtime(engine, frame, binary = compiler) {
	const policy = readFileSync(source);
	const table = engine === "plan" || engine === "vm-plan" ? checkedPlan(frame) : undefined;
	if (!table && engine !== "vm") throw new Error("Unknown engine");
	return {
		version: digest(policy),
		next(state) {
			const allowed = edges.get(state);
			if (!allowed) throw new Error("Invalid workflow state");
			if (table) return table.get(state);
			const reply = invoke(binary, ["run", source], state, { env: {} });
			if (reply !== `${allowed}\n`) throw new Error(`Invalid VM action at ${state}`);
			return allowed;
		},
	};
}
