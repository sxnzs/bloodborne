// Deterministic, in-memory conversations. No model registry, extension, profile or real tools.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runAgentLoop, runAgentLoopContinue } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";

const literal = 'm² "Ａ" $&\n東京';
const parameters = obj({ path: str() });
const user = (content) => ({ role: "user", content, timestamp: 1 });
const system = (content) => ({ role: "system", content, timestamp: 2 });
const answer = (content, stopReason = "stop", extra = {}) =>
	fauxAssistantMessage(content, { timestamp: 3, stopReason, ...extra });
const call = (id, name = "read") => fauxToolCall(name, { path: `${literal}/${id}` }, { id });
const batch = (...ids) => answer(ids.map((id) => call(id)), "toolUse");
const done = answer("No further action.");
const cut = answer([call("cut1"), call("cut2")], "length");
const guarded = answer([fauxThinking("Check both files."), fauxText("Reading now."), call("ok"), call("denied")], "toolUse");
const wide = (count) => Array.from({ length: count }, (_, i) => `file${i}`);

export const conversations = [
	{ name: "text", steps: [answer([fauxThinking("Check."), fauxText(literal)])], tools: false },
	{ name: "guarded", steps: [guarded, cut, done], handled: ["ok"] },
	{ name: "guarded-steer", steps: [guarded, cut, done], handled: ["ok"], steer: ["mid-run"] },
	{ name: "guarded-continue", steps: [guarded, cut, done, done], handled: ["ok"], finish: "continue", finishAt: 3 },
	{ name: "guarded-follow", steps: [guarded, cut, done, done], handled: ["ok"], finish: "continue", finishAt: 3, follow: ["later"] },
	{ name: "parallel", steps: [batch("slow", "fast"), done], parallel: true, handled: ["slow", "fast"] },
	{ name: "cancel", steps: [batch("cancel", "late")], parallel: true, finish: "end" },
	{ name: "sequential-cancel", steps: [batch("interrupt", "late", "last"), done], handled: ["interrupt"] },
	{ name: "abort", steps: [answer([call("skipped")], "aborted", { errorMessage: "aborted" })], finish: "continue" },
	{ name: "stream-cancel", steps: [answer([fauxText(literal.repeat(10)), call("unreached")], "toolUse")], cancelOnText: true },
	{ name: "error", steps: [answer([call("skipped")], "error", { errorMessage: "failed" })], finish: "continue" },
	{ name: "end", steps: [guarded], handled: ["ok"], finish: "end", steer: ["wait"], follow: ["later"] },
	{ name: "steering", steps: [batch("queue", "second"), done, done], handled: ["queue", "second"], prepare: true },
	{ name: "prepare", steps: [batch("ok"), answer(call("changed", "inspect"), "toolUse"), done], prepare: true, handled: ["ok", "changed"] },
	{ name: "continue", steps: [done, answer("Context only.")], finish: "continue" },
	{ name: "natural", steps: [batch("ok"), done], finish: "continue", handled: ["ok"] },
	{ name: "follow", steps: [done, done], finish: "continue", follow: ["Follow up"] },
	{ name: "priority", steps: [done, done, done], finish: "continue", steer: ["First"], follow: ["Second"] },
	{ name: "mixed", steps: [guarded, cut, done], terminate: ["denied"], handled: ["ok"] },
	{ name: "settled", steps: [guarded], terminate: ["ok", "denied"], handled: ["ok"] },
	{ name: "post-hook", steps: [batch("override")], handled: ["override"] },
	{ name: "failures", steps: [answer([call("unknown", "missing"), fauxToolCall("read", {}, { id: "invalid" }), call("throw")], "toolUse"), done], handled: ["throw"] },
	{ name: "resume", steps: [batch("ok"), done], resume: true, handled: ["ok"] },
	{ name: "empty-batch", steps: [answer([], "toolUse")] },
	{ name: "deferred", steps: [answer([], "deferred", { deferred: { id: "job", provider: "faux", api: "faux", modelId: "a" } })] },
	{ name: "eight", steps: [batch(...wide(8)), done], terminate: wide(7), handled: wide(8) },
	{ name: "limit", steps: [batch(...wide(32)), done], handled: wide(32) },
	{ name: "wide-mixed", steps: [batch(...wide(33)), done], terminate: wide(32), handled: wide(33) },
	{ name: "wide-settled", steps: [batch(...wide(33))], terminate: wide(33), handled: wide(33) },
	// Validation cases added after freezing the controller and the four-flag table.
	{ name: "five", steps: [batch(...wide(4), "denied"), done], terminate: wide(4), handled: wide(4) },
	{
		name: "combined", resume: true, parallel: true, handled: ["slow", "fast", "override"],
		steps: [batch("slow", "denied", "fast"), cut, batch("override"), done],
		steer: ["Retry", "Review"], follow: ["Summarize"], finish: "continue", finishAt: 3,
	},
];

export function runTypeScript(prompts, ...args) {
	return prompts ? runAgentLoop(prompts, ...args) : runAgentLoopContinue(...args);
}

// Setup, assertion work and the optional deep trace are outside the latency experiment.
export async function converse(scenario, run, record) {
	const faux = createFauxCore({
		api: "faux", tokenSize: { min: 2, max: 2 }, models: [{ id: "a", reasoning: true }, { id: "b" }],
	});
	faux.setResponses(scenario.steps);
	const controller = new AbortController();
	const { signal } = controller;
	const steering = [];
	const follow = [...(scenario.follow ?? [])];
	const handled = [];
	const turns = [];
	let firstText;
	let cancelled;
	let release;
	const barrier = new Promise((resolve) => { release = resolve; });
	function cancel() {
		cancelled = performance.now();
		controller.abort();
	}
	const tool = {
		name: "read", label: "Read", description: "Read a fixture", parameters,
		async execute(id, args, _signal, update) {
			handled.push(id);
			record?.({ type: "handler", id, args });
			if (id === "slow") await barrier;
			if (id === "throw") throw new Error("synthetic failure");
			if (id === "interrupt") {
				cancel();
				throw new Error("interrupted");
			}
			if (id === "queue") steering.push("during batch");
			update({ content: [fauxText("working")], details: { id } });
			return {
				content: [fauxText(`contents: ${args.path}`)], details: { id, timestamp: 123 },
				structuredContent: { path: args.path }, terminate: scenario.terminate?.includes(id) ?? false,
			};
		},
	};
	const config = {
		model: faux.getModel(), reasoning: "low", sessionId: "fixture", maxTokens: 512, temperature: 0,
		toolExecution: scenario.parallel ? "parallel" : "sequential",
		convertToLlm(messages) {
			record?.({ type: "convert", messages });
			return messages;
		},
		async transformContext(messages) {
			record?.({ type: "transform", messages });
			return messages.filter((message) => message.role !== "note");
		},
		async beforeToolCall({ toolCall, args }) {
			record?.({ type: "before", toolCall, args, aborted: signal.aborted });
			if (toolCall.id === "cancel") cancel();
			if (toolCall.id === "denied") return { block: true, reason: "not permitted", terminate: scenario.terminate?.includes("denied") };
		},
		async afterToolCall({ toolCall, args, result, isError }) {
			record?.({ type: "after", toolCall, args, result, isError, aborted: signal.aborted });
			if (toolCall.id === "override") return { content: [fauxText("redacted")], terminate: true };
		},
		prepareRequest({ context, model, thinkingLevel }) {
			record?.({ type: "prepareRequest", messages: context.messages, model, thinkingLevel });
			if (scenario.prepare && !faux.state.callCount) return { thinkingLevel: "high" };
		},
		prepareNextTurn({ message, context, toolResults, newMessages }) {
			record?.({ type: "prepareNextTurn", message, messages: context.messages, toolResults, newMessages });
			if (!scenario.prepare || faux.state.callCount !== 1) return;
			steering.push("during preparation");
			return {
				context: { messages: context.messages.slice(), tools: [{ ...tool, name: "inspect" }] },
				messages: [system("Updated tools"), user("Prepared")], model: faux.getModel("b"), thinkingLevel: "off",
			};
		},
		finishTurn({ message, context, toolResults, newMessages }) {
			const action = faux.state.callCount === (scenario.finishAt ?? 1) ? scenario.finish : undefined;
			record?.({ type: "finish", message, messages: context.messages, newMessages, toolResults, action, aborted: signal.aborted });
			if (faux.state.callCount === 1) steering.push(...(scenario.steer ?? []));
			if (action) return { action };
		},
		async getSteeringMessages() {
			const messages = steering.splice(0, 1).map(user);
			record?.({ type: "steering", messages });
			return messages;
		},
		async getFollowUpMessages() {
			const messages = follow.splice(0, 1).map(user);
			record?.({ type: "followup", messages });
			return messages;
		},
	};
	function stream(model, context, options) {
		if (!faux.getPendingResponseCount()) throw new Error(`${scenario.name}: unexpected request`);
		if (record) {
			const data = Object.fromEntries(Object.entries(options).filter(([, value]) => typeof value !== "function"));
			assert.equal(data.apiKey, undefined);
			assert.equal(data.signal, signal);
			record({ type: "request", model, context, options: { ...data, signal: { aborted: signal.aborted } } });
		}
		return faux.streamSimple(model, context, options);
	}
	function emit(event) {
		if (event.type === "turn_start") turns.push(performance.now());
		if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta" && firstText === undefined) {
			firstText = performance.now();
			if (scenario.cancelOnText) cancel();
		}
		record?.(event);
		if (event.type === "tool_execution_end" && event.toolCallId === "fast") release();
	}
	const prompts = scenario.resume ? undefined : [user("Inspect the fixture.")];
	const messages = [system("Use the granted tools."), { role: "note", content: "local only", timestamp: 1 }];
	if (scenario.resume) messages.push(user("Resume the conversation."));
	const context = { messages, tools: scenario.tools === false ? [] : [tool] };
	const start = performance.now();
	const result = await run(prompts, context, config, emit, signal, stream);
	const end = performance.now();
	record?.({ type: "return", messages: result, callerMessages: context.messages, steering, follow, aborted: signal.aborted });
	assert.equal(faux.getPendingResponseCount(), 0, `${scenario.name}: unused replies`);
	assert.equal(turns.length, scenario.steps.length, `${scenario.name}: wrong turn count`);
	assert.deepEqual(handled, scenario.handled ?? [], `${scenario.name}: wrong handler calls`);
	assert.equal(result.filter((message) => message.role === "assistant").length, scenario.steps.length);
	return { start, end, turns, firstText, cancelled, result };
}

export function sample({ start, end, turns, firstText, cancelled, result }) {
	// Charge startup to the first turn, queue selection/preparation to the preceding turn, and settlement to the last.
	turns[0] = start;
	const us = (ms) => Math.round(ms * 1e6) / 1000;
	const times = turns.map((t, i) => us((turns[i + 1] ?? end) - t));
	const metrics = { turns: times, total: us(end - start) };
	if (firstText !== undefined) metrics.firstText = us(firstText - start);
	if (cancelled !== undefined) metrics.cancel = us(end - cancelled);
	for (const message of result) {
		if (message.role === "system" && message.content === "") message.timestamp = 0;
		// The faux provider timestamps its own cancellation messages, unlike scripted replies.
		if (message.role === "toolResult" || (message.role === "assistant" && message.stopReason === "aborted")) {
			message.timestamp = 0;
			if (message.durationMs !== undefined) message.durationMs = 0;
		}
	}
	return { metrics, result };
}

export async function cold(run) {
	const scenario = conversations.find((s) => s.name === process.argv[2]);
	const conversation = await converse(scenario, run);
	// Linux preserves pre-exec RSS in getrusage. VmHWM covers only the newly loaded process image.
	const peakKiB = process.platform === "linux"
		? Number(readFileSync("/proc/self/status", "utf8").match(/^VmHWM:\s+(\d+) kB$/m)?.[1])
		: process.resourceUsage().maxRSS;
	assert.ok(Number.isSafeInteger(peakKiB) && peakKiB > 0, "Missing cold process peak RSS");
	const { metrics, result } = sample(conversation);
	console.log(JSON.stringify({ metrics: { ...metrics, peakKiB, readyMs: conversation.start, endMs: conversation.end }, result }));
}
