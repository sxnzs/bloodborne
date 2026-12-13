import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	checkedDecision,
	checkedPlan,
	compiler as dreamCompiler,
	decisions,
	digest,
	edges,
	invoke,
	recoveryFields,
	recoveryRecord,
	recoveryRuntime,
	recoverySource,
	runtime,
	source,
} from "./dream/runtime.mjs";

const root = mkdtempSync(join(tmpdir(), "dream-bench-"));
const worker = fileURLToPath(new URL("./dream/fixture.mjs", import.meta.url));
const original = 'const title = "Ａ", unit = "m²";\n';
const expected = 'const title = "New", unit = "m²";\n';
const competing = 'const title = "Other", unit = "m²";\n';
const engines = ["vm", "vm-plan", "plan", "recover"];
const native = join(root, "policy");
const nativeRecover = join(root, "recovery");
const recoveryVersion = digest(readFileSync(recoverySource));
const samples = new Map(engines.map((engine) => [engine, []]));
const permit = ["read", "edit"];

function fixture(content = original) {
	const cwd = mkdtempSync(join(root, "run-"));
	const file = join(cwd, "title.ts");
	writeFileSync(file, content);
	return { cwd, file, run: digest(cwd), events: [] };
}

function launch(test, engine, { resume = false, grants = permit, fault, error, reject, previewOnly = false } = {}) {
	const start = performance.now();
	let frame;
	if (engine === "plan") frame = invoke(native, [], "plan", { env: {} });
	if (engine === "vm-plan") frame = invoke(dreamCompiler, ["run", source], "plan", { env: {} });
	const load = performance.now() - start;
	const input = { engine, frame, run: test.run, resume, grants, fault, previewOnly };
	if (engine === "recover") Object.assign(input, { recover: nativeRecover, version: recoveryVersion });
	const result = spawnSync(process.execPath, [worker], {
		cwd: test.cwd,
		env: { HOME: root, DREAM_BLOODC: dreamCompiler },
		input: JSON.stringify(input),
		encoding: "utf8",
		timeout: 10000,
		maxBuffer: 8192,
	});
	if (result.error) throw result.error;
	if (reject) {
		assert.ok(result.status === 1 || result.status === 101, result.stderr);
		assert.equal(result.stdout, "");
		assert.match(result.stderr, reject);
		return;
	}
	if (error) {
		assert.equal(result.status, 1, result.stderr);
		assert.match(result.stderr, error);
		assert.equal(result.stdout, "");
		return;
	}
	const interrupted = fault === "before" || fault === "after";
	assert.equal(result.status, interrupted ? 86 : 0, result.stderr);
	const lines = result.stdout.trimEnd().split("\n");
	const report = interrupted ? undefined : JSON.parse(lines.pop());
	test.events.push(...lines);
	if (report) return { ...report, ms: report.ms + load, wall: performance.now() - start };
}

function judge(test, content, writes) {
	assert.deepEqual(readFileSync(test.file), Buffer.from(content), "wrong bytes");
	assert.equal(test.events.filter((event) => event === "write").length, writes, "wrong write count");
}

function observe(observed, name, test, outcome) {
	observed.set(name, {
		outcome,
		events: test.events.join(">"),
		bytes: readFileSync(test.file).toString("base64"),
		writes: test.events.filter((event) => event === "write").length,
	});
}

function verify(engine) {
	const observed = new Map();
	const read = fixture();
	const ready = launch(read, engine, { grants: ["read"], previewOnly: true });
	assert.equal(ready.outcome, "ready");
	assert.deepEqual(read.events, ["inspect", "preview", "ready"]);
	judge(read, original, 0);
	observe(observed, "ready", read, ready.outcome);
	const denied = fixture();
	const blocked = launch(denied, engine, { grants: ["read"] });
	assert.equal(blocked.outcome, "blocked");
	assert.ok(!denied.events.includes("edit"));
	judge(denied, original, 0);
	observe(observed, "blocked", denied, blocked.outcome);
	const duplicate = fixture(original.repeat(2));
	const rejected = launch(duplicate, engine);
	assert.equal(rejected.outcome, "reject");
	judge(duplicate, original.repeat(2), 0);
	observe(observed, "reject", duplicate, rejected.outcome);
	const stale = fixture();
	const failed = launch(stale, engine, { fault: "stale" });
	assert.equal(failed.outcome, "failed");
	judge(stale, "external change\n", 1);
	observe(observed, "failed", stale, failed.outcome);

	for (const scenario of ["before", "after", "conflict", "revoked", "corrupt", "foreign", "drifted", "malformed"]) {
		const test = fixture();
		const before = scenario === "before";
		launch(test, engine, { fault: before ? "before" : "after" });
		judge(test, before ? original : expected, before ? 0 : 1);
		assert.ok(!test.events.includes("verify"));
		if (scenario === "conflict") writeFileSync(test.file, competing);
		if (scenario === "foreign" || scenario === "corrupt") {
			if (scenario === "foreign") test.run = "another-run";
			else writeFileSync(join(test.cwd, "intent"), "{}");
			launch(test, engine, { resume: true, error: /Receipt mismatch|Invalid receipt/ });
			observe(observed, scenario, test, "error");
		} else if (scenario === "drifted" || scenario === "malformed") {
			const path = join(test.cwd, "intent");
			const saved = JSON.parse(readFileSync(path, "utf8"));
			if (scenario === "drifted") saved.after = digest("elsewhere");
			else saved.before = "g".repeat(64);
			writeFileSync(path, JSON.stringify(saved));
			launch(
				test,
				engine,
				scenario === "drifted"
					? { resume: true, error: /Receipt mismatch/ }
					: { resume: true, reject: /Receipt mismatch|assertion_failed|bounds_check|utf8_boundary/ },
			);
			observe(observed, scenario, test, "rejected");
		} else {
			const grants = scenario === "revoked" ? [] : ["read"];
			const result = launch(test, engine, { resume: true, grants });
			const outcomes = { before: "unknown", after: "done", conflict: "conflict", revoked: "blocked" };
			assert.equal(result.outcome, outcomes[scenario]);
			assert.equal(test.events.includes("verify"), scenario === "after");
			if (scenario === "after") {
				assert.deepEqual(test.events, ["inspect", "preview", "edit", "write", "reconcile", "verify", "done"]);
				console.log(`${engine} restart: ${test.events.join(" > ")}`);
			}
			observe(observed, scenario, test, result.outcome);
		}
		judge(test, scenario === "conflict" ? competing : before ? original : expected, before ? 0 : 1);
	}
	console.log(`${engine} PASS: read-only, denied, ambiguous, stale, before, after, conflict, revoked, corrupt, foreign, drifted, malformed`);
	return observed;
}

function percentile(rows, key, p) {
	const sorted = rows.map((row) => row[key]).sort((a, b) => a - b);
	return sorted[Math.ceil(p * rows.length) - 1].toFixed(2);
}

function trap(values, pattern = /assertion_failed|bounds_check|utf8_boundary/) {
	const result = spawnSync(nativeRecover, [], {
		input: typeof values === "string" ? values : `RECOVER1\n${values.join("\n")}\n`,
		encoding: "utf8",
		timeout: 5000,
		maxBuffer: 4096,
		env: {},
	});
	assert.equal(result.status, 101, result.stderr);
	assert.equal(result.stdout, "");
	assert.match(result.stderr, pattern);
}

function recoveryCases() {
	const base = {
		grant: "re",
		resume: "0",
		previewOnly: "0",
		intentBefore: digest(original),
		intentAfter: digest(expected),
		receiptBefore: "-",
		receiptAfter: "-",
		current: "-",
		proposed: "-",
		wrote: "0",
		verified: "0",
	};
	const decide = recoveryRuntime(nativeRecover);
	const act = (changes = {}) => decide.next({ ...base, ...changes });
	const changed = digest(competing);
	const receipt = { resume: "1", receiptBefore: base.intentBefore, receiptAfter: base.intentAfter };

	assert.equal(act(), "inspect");
	assert.equal(act({ grant: "-" }), "blocked");
	assert.equal(act({ grant: "e" }), "blocked");
	assert.equal(act({ current: base.intentBefore }), "preview");
	assert.equal(act({ current: changed }), "reject");
	assert.equal(act({ current: base.intentBefore, proposed: base.intentAfter, previewOnly: "1" }), "ready");
	assert.equal(act({ current: base.intentBefore, proposed: base.intentAfter, grant: "r" }), "blocked");
	assert.equal(act({ current: base.intentBefore, proposed: base.intentAfter }), "edit");
	assert.equal(act({ current: base.intentBefore, proposed: changed }), "reject");
	assert.equal(act({ current: changed, proposed: base.intentAfter }), "reject");
	assert.equal(act({ wrote: "1", current: base.intentAfter }), "verify");
	assert.equal(act({ wrote: "1", current: base.intentAfter, verified: "1" }), "done");
	assert.equal(act({ wrote: "1", current: changed, verified: "1" }), "failed");
	assert.equal(act(receipt), "reconcile");
	assert.equal(act({ ...receipt, current: base.intentBefore }), "unknown");
	assert.equal(act({ ...receipt, current: base.intentAfter }), "verify");
	assert.equal(act({ ...receipt, current: base.intentAfter, verified: "1" }), "done");
	assert.equal(act({ ...receipt, current: changed }), "conflict");
	assert.equal(act({ ...receipt, receiptAfter: changed }), "mismatch");
	assert.equal(act({ resume: "1" }), "invalid");
	assert.notEqual(act({ ...receipt, current: base.intentBefore, proposed: base.intentAfter }), "edit");
	assert.notEqual(act({ wrote: "1", current: base.intentAfter, proposed: base.intentAfter }), "edit");
	assert.notEqual(act({ ...receipt, receiptAfter: base.intentAfter, current: base.intentAfter }), "edit");
	assert.throws(() => recoveryRecord({ ...base, current: "x\n" }), /Invalid recovery field/);
	assert.throws(() => checkedDecision("edit"), /Invalid recovery decision/);
	assert.throws(() => checkedDecision("edit\nedit\n"), /Invalid recovery decision/);
	console.log("PASS: recovery decisions follow observed digests, permissions, explicit resume and no repeat writes");

	const good = recoveryFields.map((field) => base[field]);
	trap(`RECOVER2\n${good.join("\n")}\n`);
	trap(good.slice(0, -1));
	trap([...good, "0"]);
	trap(good.map((value, index) => (index === 0 ? "x" : value)));
	trap(good.map((value, index) => (index === 1 ? "2" : value)));
	trap(good.map((value, index) => (index === 3 ? value.slice(0, 63) : value)), /bounds_check/);
	trap(good.map((value, index) => (index === 3 ? `${value}a` : value)));
	trap(good.map((value, index) => (index === 3 ? "g".repeat(64) : value)));
	trap(good.map((value, index) => (index === 3 ? "A".repeat(64) : value)));
	trap(good.map((value, index) => (index === 3 ? `${"a".repeat(63)}λ` : value)));
	trap(good.map((value, index) => (index === 8 ? `${value}\t` : value)));
	trap(`${`RECOVER1\n${good.join("\n")}\n`.trimEnd()}`);
	trap(`RECOVER1\n${good.join("\n")}\n${"x".repeat(2048)}\n`);
	trap(`${"x".repeat(2048)}`);
	assert.equal(decisions.size, 14);
	console.log("PASS: 14 decisions, malformed headers, fields, digests, slice traps, trailing and oversized input");
}

try {
	console.log(process.version, process.platform, process.arch, "bloodc", digest(readFileSync(dreamCompiler)));
	const build = performance.now();
	invoke(dreamCompiler, ["build", source, "-o", native], "", { timeout: 30000 });
	console.log(`Trusted policy ${digest(readFileSync(source))}, native build ${(performance.now() - build).toFixed(2)} ms`);
	const recoveryBuild = performance.now();
	invoke(dreamCompiler, ["build", recoverySource, "-o", nativeRecover], "", { timeout: 30000 });
	console.log(`Recovery policy ${recoveryVersion}, native build ${(performance.now() - recoveryBuild).toFixed(2)} ms`);
	const frame = invoke(native, [], "plan", { env: {} });
	const plan = checkedPlan(frame);
	const vm = runtime("vm", undefined, dreamCompiler);
	for (const state of edges.keys()) assert.equal(vm.next(state), plan.get(state));
	assert.throws(() => checkedPlan(frame.replace("reconcile", "edit")), /Invalid plan action/);
	assert.throws(() => checkedPlan(`${frame}edit\n`), /Invalid plan length/);
	assert.throws(() => vm.next("unexpected"), /Invalid workflow state/);
	const control = fixture();
	control.events.push("write", "write");
	assert.throws(() => judge(control, original, 1), /wrong write count/);
	control.events.length = 0;
	assert.throws(() => judge(control, original.replace("²", "2"), 0), /wrong bytes/);
	console.log(`PASS: ${plan.size} reference policy edges, malformed plans, unknown state, write and byte controls`);
	recoveryCases();
	const reports = new Map();
	for (const engine of engines) reports.set(engine, verify(engine));
	for (const engine of ["vm", "vm-plan", "plan"]) {
		assert.deepEqual(reports.get("recover"), reports.get(engine), `recovery differs from ${engine}`);
	}
	console.log("PASS: native recovery matches reference outcomes, events, bytes and write counts across scenarios");
	for (let round = 0; round <= 20; round++) {
		for (let position = 0; position < engines.length; position++) {
			const engine = engines[(round + position) % engines.length];
			const test = fixture();
			const result = launch(test, engine);
			assert.equal(result.outcome, "done");
			assert.deepEqual(test.events, ["inspect", "preview", "edit", "write", "verify", "done"]);
			judge(test, expected, 1);
			if (round) samples.get(engine).push(result);
		}
	}
	for (const [engine, rows] of samples) {
		console.log(
			`${engine} n=${rows.length} workflow ms p50/p95 ${percentile(rows, "ms", 0.5)}/${percentile(rows, "ms", 0.95)}` +
				`, cold wall ms p50/p95 ${percentile(rows, "wall", 0.5)}/${percentile(rows, "wall", 0.95)}` +
				`, median host peak KiB ${percentile(rows, "hostKiB", 0.5)}`,
		);
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}
