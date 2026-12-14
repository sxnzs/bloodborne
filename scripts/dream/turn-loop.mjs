// Offline turn controller. Pi still owns streaming, permissions and every tool effect.
import {
	declareToolChanges,
	executeToolCalls,
	failToolCallsFromTruncatedMessage,
	streamAssistantResponse,
} from "../../packages/agent/dist/agent-loop.js";

const reasons = { stop: "s", toolUse: "t", length: "l", aborted: "a", error: "e", pending: "p", deferred: "d" };

function checked(frame, expected, answer) {
	if (answer !== expected) throw new Error(`Invalid Blood verdict for ${frame}: ${answer}`);
	return answer;
}

function decision(decide, frame, expected) {
	const answer = decide(frame);
	if (answer instanceof Promise) return answer.then((value) => checked(frame, expected, value));
	return checked(frame, expected, answer);
}

function response(decide, reason, count) {
	const frame = `T1R${reasons[reason]}${Number(count > 0)}`;
	if (reason === "aborted" || reason === "error") return decision(decide, frame, "halt\n");
	if (!count) return decision(decide, frame, "finish\n");
	return decision(decide, frame, reason === "length" ? "truncate\n" : "dispatch\n");
}

// T1B bounds a verdict frame, not the number of tools authorized by the host.
// All calls settled iff every group settled. Never split, retry or reorder the actual dispatch.
export function batchVerdict(decide, flags, width, offset = 0, groups = "") {
	if (flags.length > width) {
		for (let i = offset; i < flags.length; i += width) {
			const verdict = batchVerdict(decide, flags.slice(i, i + width), width);
			if (verdict instanceof Promise) {
				return verdict.then((value) => batchVerdict(decide, flags, width, i + width, groups + (value === "more\n" ? "0" : "1")));
			}
			groups += verdict === "more\n" ? "0" : "1";
		}
		return batchVerdict(decide, groups, width);
	}
	return decision(decide, `T1B${flags}`, flags.includes("0") ? "more\n" : "settled\n");
}

function updateConfig(config, update) {
	if (!update) return config;
	const level = update.thinkingLevel;
	return {
		...config,
		model: update.model ?? config.model,
		reasoning: level === undefined ? config.reasoning : level === "off" ? undefined : level,
	};
}

async function nextMessages(decide, config, hook, more) {
	const prefix = `T1F${hook}${Number(more)}`;
	let action = decision(decide, `${prefix}--`, hook === "e" ? "end\n" : "steering\n");
	if (action instanceof Promise) action = await action;
	if (action === "end\n") return;
	let pending = (await config.getSteeringMessages?.()) ?? [];
	action = decision(decide, `${prefix}${Number(pending.length > 0)}-`, more || pending.length ? "next\n" : "followup\n");
	if (action instanceof Promise) action = await action;
	if (action === "next\n") return pending;
	pending = (await config.getFollowUpMessages?.()) ?? [];
	action = decision(decide, `${prefix}0${Number(pending.length > 0)}`, pending.length || hook === "c" ? "next\n" : "end\n");
	if (action instanceof Promise) action = await action;
	if (action === "next\n") return pending;
}

export async function runBloodLoop(decide, prompts, context, config, emit, signal, stream) {
	if (!prompts) {
		if (!context.messages.length) throw new Error("Cannot continue: no messages in context");
		if (context.messages.at(-1).role === "assistant") throw new Error("Cannot continue from message role: assistant");
	}
	const newMessages = prompts ? declareToolChanges(context, prompts).slice() : [];
	// Pi appends directly to the caller's history on continuation, but not on a new prompt.
	context = prompts ? { ...context, messages: [...context.messages, ...newMessages] } : { ...context };
	await emit({ type: "agent_start" });
	await emit({ type: "turn_start" });
	for (const message of newMessages) {
		await emit({ type: "message_start", message });
		await emit({ type: "message_end", message });
	}
	let pending = (await config.getSteeringMessages?.()) ?? [];
	let last;
	while (pending) {
		let prepared = [];
		if (last) {
			const update = await config.prepareNextTurn?.(last);
			context = update?.context ?? context;
			config = updateConfig(config, update);
			prepared = update?.messages ?? [];
			if (!pending.length) pending = (await config.getSteeringMessages?.()) ?? [];
			await emit({ type: "turn_start" });
		}
		for (const message of declareToolChanges(context, [...prepared, ...pending])) {
			await emit({ type: "message_start", message });
			await emit({ type: "message_end", message });
			context.messages.push(message);
			newMessages.push(message);
		}
		const update = await config.prepareRequest?.(
			{ context, model: config.model, thinkingLevel: config.reasoning ?? "off" }, signal,
		);
		context = update?.context ?? context;
		config = updateConfig(config, update);
		const message = await streamAssistantResponse(context, config, signal, emit, stream);
		newMessages.push(message);
		const calls = message.content.filter((block) => block.type === "toolCall");
		let action = response(decide, message.stopReason, calls.length);
		if (action instanceof Promise) action = await action;
		let more = false;
		const toolResults = [];
		if (action === "dispatch\n" || action === "truncate\n") {
			const batch = action === "truncate\n"
				? await failToolCallsFromTruncatedMessage(calls, emit)
				: await executeToolCalls(context, message, config, signal, emit);
			let flags = action === "truncate\n" ? "0".repeat(calls.length) : "";
			for (const call of batch.finalizedCalls) flags += call.result.terminate === true ? "1" : "0";
			const verdict = batchVerdict(decide, flags, 32);
			more = (verdict instanceof Promise ? await verdict : verdict) === "more\n";
			toolResults.push(...batch.messages);
			context.messages.push(...toolResults);
			newMessages.push(...toolResults);
		}
		last = { message, toolResults, context, newMessages };
		const hook = await config.finishTurn?.(last, signal);
		await emit({ type: "turn_end", message, toolResults });
		if (action === "halt\n") break;
		pending = await nextMessages(decide, config, hook?.action === "continue" ? "c" : hook?.action === "end" ? "e" : "n", more);
	}
	await emit({ type: "agent_end", messages: newMessages });
	return newMessages;
}
