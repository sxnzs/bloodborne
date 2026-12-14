// Separate process startup, resident memory and transport costs from the warm turn measurement.
import assert from "node:assert/strict";
import { invoke } from "./runtime.mjs";
import { withWorker } from "./turn-worker.mjs";

export function workerEntry(module, binary) {
	const time = process.platform === "darwin" ? ["-l", binary] : ["-f", "%M", binary];
	return `import { withWorker } from ${module};
const timed = process.argv[3] === "rss";
const { count, stderr } = await withWorker(timed ? "/usr/bin/time" : ${JSON.stringify(binary)},
	timed ? ${JSON.stringify(time)} : [], (request) => cold(runBloodLoop.bind(null, request)));
console.log(JSON.stringify({ count, stderr }));
`;
}

export function coldWorker(launch, expected) {
	const read = (output) => {
		const lines = output.trimEnd().split("\n");
		assert.equal(lines.length, 2);
		const { count, stderr } = JSON.parse(lines[1]);
		assert.equal(count, expected);
		return { ...JSON.parse(lines[0]), stderr };
	};
	const direct = read(launch());
	assert.equal(direct.stderr, "");
	// The OS monitor waits for worker exit. Never charge its launch to the candidate's cold latency.
	const measured = read(launch("rss"));
	assert.deepEqual(measured.result, direct.result);
	const bytes = process.platform === "darwin";
	const raw = bytes ? measured.stderr.match(/^\s*(\d+)\s+maximum resident set size$/m)?.[1] : measured.stderr.trim();
	const workerKiB = Number(raw) / (bytes ? 1024 : 1);
	assert.ok(workerKiB > 0 && Number.isFinite(workerKiB), "Missing worker peak RSS");
	const hostKiB = measured.metrics.peakKiB;
	const metrics = { ...direct.metrics, directHostKiB: direct.metrics.peakKiB, hostKiB, workerKiB, peakKiB: hostKiB + workerKiB };
	return { metrics, result: direct.result };
}

export function residentKiB(pid) {
	const value = Number(invoke("/bin/ps", ["-o", "rss=", "-p", String(pid)], "", { env: {} }));
	assert.ok(Number.isSafeInteger(value) && value > 0, "Missing worker RSS");
	return value;
}

// Each sample averages a serial replay of all 244 requests. No pipelining or fixture setup.
export async function profileWorker(binary, traces, warmups, rounds) {
	const calls = Object.values(traces).flatMap(({ decisions }) => decisions);
	const native = [];
	const echo = [];
	const echoes = calls.map(({ frame }) => ({ frame, answer: `${frame}\n` }));
	async function replay(request, inputs, samples) {
		const start = performance.now();
		for (const { frame, answer } of inputs) {
			const reply = await request(frame);
			if (reply !== answer) throw new Error(`Unexpected replay result for ${frame}`);
		}
		samples.push((performance.now() - start) * 1000 / calls.length);
	}
	const expected = calls.length * (warmups + rounds);
	const real = await withWorker(binary, [], async (request) => {
		const control = await withWorker(binary, ["--echo"], async (bounce) => {
			for (let i = 0; i < warmups + rounds; i++) {
				if (i % 2 === 0) await replay(bounce, echoes, echo);
				await replay(request, calls, native);
				if (i % 2 === 1) await replay(bounce, echoes, echo);
			}
		});
		assert.equal(control.count, expected);
	});
	assert.equal(real.count, expected);
	const instrumented = await withWorker(binary, ["--profile"], async (request) => {
		for (let i = 0; i < 100; ++i) {
			for (const { frame, answer } of calls) assert.equal(await request(frame), answer);
		}
	});
	assert.equal(instrumented.count, 100 * calls.length);
	const computeUs = Number(instrumented.stderr) / 1000 / instrumented.count;
	assert.ok(computeUs > 0 && Number.isFinite(computeUs));
	return {
		native: native.slice(warmups), echo: echo.slice(warmups), calls: calls.length,
		computeUs, profiled: instrumented.count,
	};
}
