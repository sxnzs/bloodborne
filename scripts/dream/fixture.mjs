// Disposable offline host. No user workspace, provider, tool registration or production journal.
import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createEditTool } from "../../packages/coding-agent/dist/core/tools/edit.js";
import { computeEditsDiff } from "../../packages/coding-agent/dist/core/tools/edit-diff.js";
import { withFileMutationQueue } from "../../packages/coding-agent/dist/core/tools/file-mutation-queue.js";
import { digest, recoveryRuntime, runtime } from "./runtime.mjs";

const { engine, frame, run, resume, grants, fault, previewOnly, recover, version } = JSON.parse(readFileSync(0, "utf8"));
const cwd = process.cwd();
const file = join(cwd, "title.ts");
const journal = join(cwd, "intent");
const edits = [{ oldText: '"A"', newText: '"New"' }];
const before = 'const title = "Ａ", unit = "m²";\n';
const after = 'const title = "New", unit = "m²";\n';
const expectedDiff = `-1 ${before}+1 ${after.trimEnd()}`;
const started = performance.now();
const policy = engine === "recover" ? undefined : runtime(engine, frame);
const recovery = engine === "recover" ? recoveryRuntime(recover) : undefined;
if (recovery && (typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version))) throw new Error("Invalid recovery version");
const intent = { run, cwd, engine, version: recovery ? version : policy.version, before: digest(before), after: digest(after) };
const has = (permission) => grants.includes(permission);
const trace = (event) => writeSync(1, `${event}\n`);

function restore() {
	const bytes = readFileSync(journal);
	if (bytes.length > 1024) throw new Error("Oversized receipt");
	const saved = JSON.parse(bytes.toString("utf8"));
	if (Object.keys(saved).length !== Object.keys(intent).length) throw new Error("Invalid receipt");
	for (const [key, value] of Object.entries(intent)) {
		if (saved[key] !== value) throw new Error(`Receipt mismatch: ${key}`);
	}
	return "pending";
}

// Bind the receipt to this run in the host, but leave the digest comparison to native Blood.
function restoreRecovery() {
	const bytes = readFileSync(journal);
	if (bytes.length > 1024) throw new Error("Oversized receipt");
	let saved;
	try {
		saved = JSON.parse(bytes.toString("utf8"));
	} catch {
		throw new Error("Invalid receipt");
	}
	if (Object.keys(saved).length !== Object.keys(intent).length) throw new Error("Invalid receipt");
	for (const key of ["run", "cwd", "engine", "version"]) {
		if (saved[key] !== intent[key]) throw new Error(`Receipt mismatch: ${key}`);
	}
	return {
		before: typeof saved.before === "string" ? saved.before : "-",
		after: typeof saved.after === "string" ? saved.after : "-",
	};
}

async function execute() {
	if (!has("read")) return "blocked";
	let state = resume ? restore() : "start";
	for (let step = 0; step < 5; step++) {
		const action = policy.next(state);
		trace(action);
		switch (action) {
			case "inspect":
				state = digest(await readFile(file)) === intent.before ? "unique" : "ambiguous";
				break;
			case "preview": {
				const preview = await computeEditsDiff(file, edits, cwd);
				if (preview.diff !== expectedDiff) return "reject";
				state = previewOnly ? "readonly" : has("edit") ? "approved" : "denied";
				break;
			}
			case "edit": {
				if (!has("edit") || resume) throw new Error("Unauthorized edit");
				writeFileSync(journal, JSON.stringify(intent), { flag: "wx", mode: 0o600, flush: true });
				if (fault === "before") process.exit(86);
				const tool = createEditTool(cwd, {
					operations: {
						access,
						readFile,
						async writeFile(path, content) {
							if (path !== file || digest(content) !== intent.after || digest(await readFile(path)) !== intent.before)
								throw new Error("Stale edit");
							writeFileSync(path, content, { flush: true });
							trace("write");
							if (fault === "after") process.exit(86);
						},
					},
				});
				await tool.execute(run, { path: file, edits });
				state = "present";
				break;
			}
			case "reconcile": {
				const current = await withFileMutationQueue(file, async () => digest(await readFile(file)));
				state = current === intent.after ? "present" : current === intent.before ? "unchanged" : "different";
				break;
			}
			case "verify":
				if (fault === "stale") writeFileSync(file, "external change\n");
				state = digest(await readFile(file)) === intent.after ? "checked" : "failed";
				break;
			default:
				return action;
		}
	}
	throw new Error("Workflow step budget exhausted");
}

async function executeRecovery() {
	if (!has("read")) return "blocked";
	const facts = {
		grant: has("edit") ? (has("read") ? "re" : "e") : has("read") ? "r" : "-",
		resume: resume ? "1" : "0",
		previewOnly: previewOnly ? "1" : "0",
		intentBefore: intent.before,
		intentAfter: intent.after,
		receiptBefore: "-",
		receiptAfter: "-",
		current: "-",
		proposed: "-",
		wrote: "0",
		verified: "0",
	};
	if (resume) {
		const receipt = restoreRecovery();
		facts.receiptBefore = receipt.before;
		facts.receiptAfter = receipt.after;
	}
	let written = false;
	for (let step = 0; step < 8; step++) {
		const action = recovery.next(facts);
		if (action === "invalid") throw new Error("Invalid receipt");
		if (action === "mismatch") throw new Error("Receipt mismatch");
		trace(action);
		switch (action) {
			case "inspect":
				facts.current = digest(await readFile(file));
				break;
			case "reconcile":
				facts.current = await withFileMutationQueue(file, async () => digest(await readFile(file)));
				break;
			case "preview": {
				const preview = await computeEditsDiff(file, edits, cwd);
				if (preview.diff !== expectedDiff) return "reject";
				facts.proposed = intent.after;
				break;
			}
			case "edit": {
				if (!has("edit") || resume || written) throw new Error("Unauthorized edit");
				const current = await withFileMutationQueue(file, async () => digest(await readFile(file)));
				if (current !== intent.before) throw new Error("Stale edit");
				writeFileSync(journal, JSON.stringify(intent), { flag: "wx", mode: 0o600, flush: true });
				if (fault === "before") process.exit(86);
				const tool = createEditTool(cwd, {
					operations: {
						access,
						readFile,
						async writeFile(path, content) {
							if (path !== file || digest(content) !== intent.after || digest(await readFile(path)) !== intent.before)
								throw new Error("Stale edit");
							writeFileSync(path, content, { flush: true });
							trace("write");
							if (fault === "after") process.exit(86);
						},
					},
				});
				await tool.execute(run, { path: file, edits });
				written = true;
				facts.wrote = "1";
				facts.current = await withFileMutationQueue(file, async () => digest(await readFile(file)));
				break;
			}
			case "verify":
				if (fault === "stale") writeFileSync(file, "external change\n");
				facts.current = await withFileMutationQueue(file, async () => digest(await readFile(file)));
				facts.verified = "1";
				break;
			default:
				return action;
		}
	}
	throw new Error("Workflow step budget exhausted");
}

const outcome = engine === "recover" ? await executeRecovery() : await execute();
trace(JSON.stringify({ outcome, ms: performance.now() - started, hostKiB: process.resourceUsage().maxRSS }));
