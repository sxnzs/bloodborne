// Synchronous scheduling only. No provider, tools, queues, or hooks are callable by a policy.
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { AgentToolCallOutcome, AgentTurnDecision, ToolExecutionMode } from "./types.ts";

interface TurnPolicy {
	response(reason: AssistantMessage["stopReason"], calls: boolean): "halt" | "finish" | "truncate" | "dispatch";
	more(finalized: AgentToolCallOutcome[], callCount: number): boolean;
	schedule(
		hook: AgentTurnDecision["action"] | undefined,
		more: boolean,
		steering?: boolean,
		followUp?: boolean,
	): "steering" | "followup" | "next" | "end";
	repoll(pending: boolean): boolean;
	execution(globalSequential: boolean, toolSequential: boolean): ToolExecutionMode;
	declaration(pending: "absent" | "clean" | "dirty", changed: boolean): "keep" | "insert" | "replace";
	resume(assistant: boolean, steering: boolean, followUp: boolean): "context" | "steering" | "followup" | "reject";
}

// Ordinary Pi and browser consumers need no compiler, filesystem or checkout assets.
const pi: TurnPolicy = {
	response(reason, calls) {
		if (reason === "error" || reason === "aborted") return "halt";
		if (!calls) return "finish";
		return reason === "length" ? "truncate" : "dispatch";
	},
	more(finalized) {
		return !finalized.length || finalized.some((call) => call.result.terminate !== true);
	},
	schedule(hook, more, steering, followUp) {
		if (hook === "end") return "end";
		if (steering === undefined) return "steering";
		if (more || steering) return "next";
		if (followUp === undefined) return "followup";
		return followUp || hook === "continue" ? "next" : "end";
	},
	repoll: (pending) => !pending,
	execution: (globalSequential, toolSequential) => (globalSequential || toolSequential ? "sequential" : "parallel"),
	declaration(pending, changed) {
		if (!changed && pending !== "dirty") return "keep";
		return pending === "absent" ? "insert" : "replace";
	},
	resume(assistant, steering, followUp) {
		if (!assistant) return "context";
		return steering ? "steering" : followUp ? "followup" : "reject";
	},
};

export let turnPolicy = pi;

// Private checkout bootstrap, deliberately not exported by the package entry point.
export function installTurnPolicy(policy: TurnPolicy): void {
	if (turnPolicy !== pi) throw new Error("Turn policy already installed");
	turnPolicy = Object.freeze(policy);
}
