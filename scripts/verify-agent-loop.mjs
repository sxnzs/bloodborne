// Exercise the real agent and low-level entry points, not the offline controller.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { obj } from "@earendil-works/pi-schema";
import { installTurnPolicy } from "../packages/agent/dist/turn-policy.js";
import { loadAgentPolicy } from "./dream/agent-policy.mjs";
import { conversations, converse, runTypeScript } from "./dream/turn-fixtures.mjs";
import { agentSpec, checkedTable } from "./dream/turn-table.mjs";

const source = readFileSync(agentSpec.source);
const text = readFileSync(agentSpec.table, "utf8");
assert.throws(() => checkedTable(text, Buffer.concat([source, Buffer.from("\n")]), agentSpec), /Stale/);
for (const [key, answer] of agentSpec.frames()) {
	const bad = text.replace(`${key} ${answer}`, `${key} ${answer === "keep" ? "insert" : "keep"}`);
	assert.throws(() => checkedTable(bad, source, agentSpec), /Invalid turn table entry/);
}

const policy = loadAgentPolicy();
const counts = new Map();
const observed = {};
for (const [name, decide] of Object.entries(policy)) {
	observed[name] = (...args) => {
		counts.set(name, (counts.get(name) ?? 0) + 1);
		return decide(...args);
	};
}

async function replay() {
	const records = [];
	for (const scenario of conversations) {
		await converse(scenario, runTypeScript, (event) => records.push(structuredClone(event)));
	}
	return records;
}

try {
	mock.method(Date, "now", () => 1000);
	mock.method(performance, "now", () => 1);
	const baseline = await replay();
	installTurnPolicy(observed);
	assert.throws(() => installTurnPolicy(policy), /already installed/);
	assert.deepEqual(await replay(), baseline);
	assert.equal(baseline.length, 3392);
	assert.equal(counts.get("response"), 63);
	console.log(`PASS ${conversations.length} live loop replays, ${baseline.length} identical observations`);
} finally {
	mock.restoreAll();
}

// A sequential tool overrides the parallel default. A terminating batch leaves the
// next two one-at-a-time messages available to separate continue() calls.
const faux = createFauxCore({ api: "faux", models: [{ id: "a" }] });
const tool = {
	name: "serial", label: "serial", description: "fixture", parameters: obj({}), executionMode: "sequential",
	async execute() { return { content: [], details: {}, terminate: true }; },
};
const agent = new Agent({
	initialState: { model: faux.getModel(), tools: [tool], messages: [fauxAssistantMessage("previous")] },
	streamFn: faux.streamSimple.bind(faux),
	finishTurn: () => ({ action: "end" }),
});
const input = (content) => ({ role: "user", content, timestamp: 1 });
agent.steer(input("one"));
agent.steer(input("two"));
agent.followUp(input("three"));
const calls = ["a", "b"].map((id) => fauxToolCall("serial", {}, { id }));
faux.setResponses([fauxAssistantMessage(calls, { stopReason: "toolUse" }), fauxAssistantMessage("ok"), fauxAssistantMessage("done")]);
const events = [];
agent.subscribe((event) => {
	if (event.type === "tool_execution_start" || event.type === "tool_execution_end") events.push(event.toolCallId);
});
for (const expected of ["one", "two", "three"]) {
	await agent.continue();
	assert.equal(agent.state.messages.findLast((message) => message.role === "user").content, expected);
}
assert.deepEqual(events, ["a", "a", "b", "b"]);
await assert.rejects(agent.continue(), /Cannot continue from message role/);
assert.equal(counts.get("resume"), 4);
assert.deepEqual([...counts.keys()].sort(), Object.keys(policy).sort());
console.log("PASS resume, queue priority, serial override, live decisions:", Object.fromEntries(counts));
