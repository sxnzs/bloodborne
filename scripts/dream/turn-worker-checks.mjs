// Compile only the trusted policy and exercise the native transport independently of timing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { digest, invoke } from "./runtime.mjs";
import { conversations, converse } from "./turn-fixtures.mjs";
import { runBloodLoop } from "./turn-loop.mjs";
import { packet, withWorker } from "./turn-worker.mjs";

export function buildWorker(root, compiler, source) {
	const rust = invoke(compiler, ["emit-rust", source], "", { maxBuffer: 262144 });
	// Retain the generated machine and policy verbatim. Replace only the standalone stdin-to-EOF entry.
	const entry = rust.indexOf("\nfn main()");
	assert.ok(entry > 0 && rust.slice(entry).includes("if let Err(e)=f0(&mut m,vec![],0)"));
	assert.equal(rust.match(/^pub fn f\d+</gm)?.length, 1, "Expected turn.blood's single main");
	const policy = join(root, "policy.rs");
	writeFileSync(policy, rust.slice(0, entry));
	const binary = join(root, "turn-worker");
	const wrapper = resolve("scripts/dream/turn-worker.rs");
	const before = performance.now();
	invoke("rustc", ["--edition=2024", "-Funsafe-code", "-Dwarnings", "-C", "overflow-checks=yes", "-O", "-o", binary, wrapper],
		"", { timeout: 30000, env: { ...process.env, TURN_POLICY: policy } });
	return {
		binary, buildMs: performance.now() - before,
		identity: {
			rustc: invoke("rustc", ["--version"], "").trim(), rust: digest(rust), wrapper: digest(readFileSync(wrapper)),
			worker: digest(readFileSync(binary)), transport: digest(readFileSync("scripts/dream/turn-worker.mjs")),
			workerChecks: digest(readFileSync("scripts/dream/turn-worker-checks.mjs")),
			faults: digest(readFileSync("scripts/dream/turn-worker-fault.mjs")),
		},
	};
}

export async function checkWorker(binary, frames, invalid) {
	const start = performance.now();
	const { count } = await withWorker(binary, [], async (request) => {
		console.log(`First post-build worker launch to ready: ${(performance.now() - start).toFixed(2)} ms (one observation)`);
		for (const [frame, expected] of frames) {
			const reply = await request(frame);
			assert.equal(reply, `${expected}\n`, frame);
		}
		for (const frame of invalid) assert.throws(() => request(frame), /Invalid worker request/);
	});
	assert.equal(count, frames.size);
	const bad = [
		...invalid.map((frame) => packet(2, frame)),
		packet(1, "T1Rt1"), packet(3, "T1Rt1"), packet(2, "T1Rt1").subarray(0, 3),
		packet(2, "T1Rt1").subarray(0, 7), packet(2, "T1Rt\xff"),
	];
	for (const malformed of bad) {
		const result = spawnSync(binary, [], {
			input: Buffer.concat([packet(1, "T1Rs0"), malformed]), env: {}, timeout: 5000, maxBuffer: 4096,
		});
		assert.ifError(result.error);
		assert.equal(result.status, 1);
		assert.deepEqual(result.stdout, Buffer.concat([Buffer.from("T1 ready\n"), packet(1, "finish\n")]));
	}
	await faults();
	console.log(`PASS worker: ${count} frames, ${invalid.length} host rejections, ${bad.length} fatal wire inputs after a correct reply`);
}

async function faults() {
	const peer = resolve("scripts/dream/turn-worker-fault.mjs");
	const guarded = conversations.find(({ name }) => name === "guarded");
	const cases = new Map([
		["exit", /Worker exited: 17/], ["stall", /Worker timed out/], ["short", /Worker exited/],
		["stale", /Invalid worker reply header/], ["extra", /Invalid worker framing/],
		["oversize", /Worker reply overflow/], ["wrong", /Invalid Blood verdict for T1Rt1/],
	]);
	for (const [fault, expected] of cases) {
		const events = [];
		await assert.rejects(withWorker(process.execPath, [peer, fault], (request) =>
			converse(guarded, runBloodLoop.bind(null, request), (event) => events.push(event.type)), 1000), expected);
		assert.equal(events.filter((type) => type === "request").length, 1);
		assert.ok(!events.includes("handler") && !events.includes("tool_execution_start") && !events.includes("agent_end"));
	}
	const after = [];
	await assert.rejects(withWorker(process.execPath, [peer, "post-dispatch"], (request) =>
		converse(guarded, runBloodLoop.bind(null, request), (event) => after.push(event))), /Worker exited: 18/);
	assert.deepEqual(after.filter((event) => event.type === "handler").map((event) => event.id), ["ok"]);
	assert.equal(after.filter((event) => event.type === "request").length, 1);
	assert.ok(!after.some((event) => event.type === "finish" || event.type === "agent_end"));
	await assert.rejects(withWorker(process.execPath, [peer, "receipt"], (request) => request("T1Rt1")), /Invalid worker framing/);
	await assert.rejects(withWorker(`${peer}.missing`, [], () => assert.fail()), /ENOENT/);
	console.log("PASS missing worker, exit before and after dispatch, timeout, partial, stale, extra, oversized, wrong-phase replies and incorrect final count");
}

export async function workerParity(binary, traces, capture, compare) {
	let expected = 0;
	const { count } = await withWorker(binary, [], async (request) => {
		for (const scenario of conversations) {
			const { decisions, trace } = traces[scenario.name];
			const seen = [];
			const actual = await capture(scenario, runBloodLoop.bind(null, async (frame) => {
				const answer = await request(frame);
				seen.push({ frame, answer });
				return answer;
			}));
			compare(`${scenario.name}/worker`, actual, trace);
			assert.deepEqual(seen, decisions, scenario.name);
			expected += decisions.length;
		}
	});
	assert.equal(count, expected);
	console.log(`PASS persistent worker: ${conversations.length} complete conversations, ${count} live decisions in one worker`);
}
