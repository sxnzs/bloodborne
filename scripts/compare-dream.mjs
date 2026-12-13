// Offline comparison: one fixed read-only graph, the same native calls and synthetic workspaces.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { admitGraph, emitGraph, planCompiler } from "./dream/graph.mjs";
import { digest } from "./dream/runtime.mjs";

const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
assert(isAbsolute(binDir));
const root = mkdtempSync(join(tmpdir(), "dream-search-"));
const tools = ["bgrep", "bawk"];
const search = { tool: "bgrep", piped: false, args: ["-n", "--", "^export ", "fixture.ts"] };
const count = (hits) => ({ tool: "bawk", piped: true, args: [hits, "END {print NR}"] });
const batchSize = 16;
const rounds = 30;
const source = readFileSync(new URL("../packages/agent/blood/count-exports.blood", import.meta.url), "utf8");
const scope = { grants: new Set(tools), files: new Set(["fixture.ts"]) };

function program(size) {
	return `${source.replace("fn main()", "priv fn query()")}
	fn main() needs { Tools, Output } {
		let mut i: u64 = 0
		while i < ${size} {
			query()
			i += 1
		}
	}`;
}

function host(cases, { grants = tools, budget = 32, receipt, pause = false } = {}) {
	let index = 0;
	let hits;
	let spent = receipt ? 1 : 0;
	const calls = [];
	if (!tools.every((name) => grants.includes(name))) throw new Error("Missing capability");
	function dispatch(request) {
		const item = cases[index];
		assert.ok(item, "Unexpected call");
		const expected = hits === undefined ? search : count(hits);
		assert.deepEqual(request, expected);
		if (!grants.includes(request.tool)) throw new Error("Revoked capability");
		let output;
		if (receipt && index === 0 && hits === undefined) {
			assert.deepEqual(receipt.request, request);
			if (receipt.cwd !== item.cwd || receipt.version !== digest(readFileSync(item.path))) {
				throw new Error("Stale receipt");
			}
			output = receipt.output;
		} else {
			if (++spent > budget) throw new Error("Call budget exhausted");
			calls.push({ index, ...request });
			const result = spawnSync(join(binDir, request.tool), request.args.slice(request.piped ? 1 : 0), {
				cwd: item.cwd,
				env: {},
				input: request.piped ? request.args[0] : "",
				encoding: "utf8",
				maxBuffer: 65536,
				timeout: 3000,
			});
			if (result.error) throw result.error;
			if (request.tool === "bgrep" && result.status === 1) output = "";
			else {
				assert.equal(result.status, 0, result.stderr);
				output = result.stdout;
			}
			if (pause) {
				assert.deepEqual(request, search);
				const saved = { cwd: item.cwd, version: digest(readFileSync(item.path)), request, output };
				throw new Error("Paused", { cause: saved });
			}
		}
		if (request.tool === "bgrep" && output !== "") hits = output;
		else {
			index++;
			hits = undefined;
		}
		return output;
	}
	return { calls, dispatch, completed: () => index };
}

async function interpret(size, dispatch) {
	const child = spawn(planCompiler, ["pi-vm", "-"], { env: {}, cwd: root, timeout: 10000 });
	const closed = new Promise((resolve) => child.once("close", resolve));
	let error = "";
	child.on("error", (err) => { error = err.message; });
	child.stdin.on("error", (err) => { error = err.message; });
	child.stderr.on("data", (data) => { error = (error + data).slice(0, 1024); });
	const lines = createInterface({ input: child.stdout });
	try {
		child.stdin.write(`${JSON.stringify([program(size), tools])}\n`);
		let output;
		for await (const line of lines) {
			assert.equal(output, undefined);
			const frame = JSON.parse(line);
			if (typeof frame.output === "string") output = frame.output;
			else child.stdin.write(`${JSON.stringify(dispatch(frame))}\n`);
		}
		assert.equal(await closed, 0, error);
		assert.equal(typeof output, "string");
		return output;
	} finally {
		lines.close();
		child.kill();
		await closed;
	}
}

async function replay(engine, item) {
	const run = engine === "graph" ? (dispatch) => admitGraph(emitGraph(source), scope)(dispatch) :
		(dispatch) => interpret(1, dispatch);
	const first = host([item], { pause: true });
	let receipt;
	await assert.rejects(async () => run(first.dispatch), (error) => {
		receipt = error.cause;
		return error.message === "Paused";
	});
	assert.deepEqual(first.calls.map((call) => call.tool), ["bgrep"]);
	const resumed = host([item], { receipt, budget: 2 });
	assert.equal(await run(resumed.dispatch), `${item.expected}\n`);
	assert.deepEqual(resumed.calls.map((call) => call.tool), ["bawk"]);
	const exhausted = host([item], { receipt, budget: 1 });
	await assert.rejects(async () => run(exhausted.dispatch), /Call budget exhausted/);
	assert.equal(exhausted.calls.length, 0);
	assert.throws(() => host([item], { receipt, grants: ["bgrep"] }), /Missing capability/);
	const stale = host([item], { receipt: { ...receipt, version: "stale" } });
	await assert.rejects(async () => run(stale.dispatch), /Stale receipt/);
	assert.equal(stale.calls.length, 0);
	console.log(`${engine} PASS: resume without repeat search, cumulative limit, revoked grant, stale input`);
}

try {
	const cases = Array.from({ length: batchSize }, (_, i) => {
		const cwd = mkdtempSync(join(root, "case-"));
		const path = join(cwd, "fixture.ts");
		const expected = [0, 1, 8, 64][i % 4];
		const rows = Array.from({ length: expected }, (_, n) => `export const n${n} = "m²";`);
		writeFileSync(path, `// export ignored\n${rows.join("\n")}\n`);
		return { cwd, path, expected };
	});
	const answer = cases.map((item) => `${item.expected}\n`).join("");
	const variants = ["graph", "compile+graph", "batch-vm", "cold-vm"];
	const times = new Map(variants.map((name) => [name, []]));
	console.log(process.version, process.platform, process.arch, `batch=${batchSize} rounds=${rounds}`);
	console.log("bloodc", digest(readFileSync(planCompiler)), "source", digest(source));
	for (const tool of tools) console.log(tool, digest(readFileSync(join(binDir, tool))));
	const frame = emitGraph(source);
	console.log("graph", frame.trim());
	const cached = admitGraph(frame, scope);
	await replay("graph", cases[2]);
	await replay("vm", cases[2]);
	for (let round = 0; round <= rounds; round++) {
		let reference;
		for (let i = 0; i < variants.length; i++) {
			const variant = variants[(i + round) % variants.length];
			const { dispatch, calls, completed } = host(cases);
			const start = performance.now();
			let output = "";
			if (variant === "graph" || variant === "compile+graph") {
				const execute = variant === "graph" ? cached : admitGraph(emitGraph(source), scope);
				for (let n = 0; n < batchSize; n++) output += execute(dispatch);
			} else if (variant === "batch-vm") output = await interpret(batchSize, dispatch);
			else for (let n = 0; n < batchSize; n++) output += await interpret(1, dispatch);
			const elapsed = performance.now() - start;
			assert.equal(output, answer);
			assert.equal(completed(), batchSize);
			assert.equal(calls.length, 28);
			reference ??= calls;
			assert.deepEqual(calls, reference);
			if (round) times.get(variant).push(elapsed);
		}
	}
	for (const [name, rows] of times) {
		rows.sort((a, b) => a - b);
		const median = (rows[rounds / 2 - 1] + rows[rounds / 2]) / 2;
		const p95 = rows[Math.ceil(rounds * 0.95) - 1];
		console.log(`${name}: ${rounds * batchSize} answers, ${rounds * 28} calls, batch median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`);
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}
