// Exercise the checkout's native producers through the actual local tools, without a model or profile.
import assert from "node:assert/strict";
import { chmod, lstat, mkdtemp, open, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runBloodBinary, stageBloodFile } from "../packages/coding-agent/dist/core/blood-native.js";
import { writeFileAtomic } from "../packages/coding-agent/dist/core/tools/atomic-write.js";
import { createEditTool } from "../packages/coding-agent/dist/core/tools/edit.js";
import { createWriteTool } from "../packages/coding-agent/dist/core/tools/write.js";

const cwd = await mkdtemp(join(tmpdir(), "bloodborne-write-"));
const file = join(cwd, "fixture.txt");
const alias = join(cwd, "alias.txt");
const writer = resolve(".artifacts/dream/bwrite");
const splice = resolve(".artifacts/dream/splice");
const missing = join(cwd, "missing");
process.env.BLOODBORNE = "1";
process.env.BLOODBORNE_BWRITE = writer;
process.env.BLOODBORNE_SPLICE = splice;
delete process.env.BLOODBORNE_DREAM_FILE;
delete process.env.BLOODBORNE_DREAM_DIR;
const write = createWriteTool(cwd);
const edit = createEditTool(cwd);
const put = (content, path = file) => write.execute("write", { path, content });
const replace = (oldText, newText) => edit.execute("edit", { path: file, edits: [{ oldText, newText }] });

try {
	for (const content of ["", "\n", "㊙\0\r\nλ\r\n", "\ufeff𐍈\n", "é".repeat(32768)]) {
		await put(content);
		assert.deepEqual(await readFile(file), Buffer.from(content));
	}
	await put("new", "nested/file.txt");
	assert.equal(await readFile(join(cwd, "nested/file.txt"), "utf8"), "new");
	await chmod(file, 0o751);
	await symlink("fixture.txt", alias);
	await put("\ufeff𐍈\r\nＡ m²\r\nlast\n", alias);
	await edit.execute("edit", { path: alias, edits: [
		{ oldText: "last", newText: "tail\nend" },
		{ oldText: "A", newText: "start\nnext" },
	] });
	const expected = "\ufeff𐍈\r\nstart\r\nnext m²\r\ntail\nend\n";
	assert.deepEqual(await readFile(file), Buffer.from(expected));
	assert.equal((await lstat(file)).mode & 0o777, 0o751);
	assert((await lstat(alias)).isSymbolicLink());
	console.log("PASS native write and edit: empty, 64 KiB, BOM, NUL, Unicode, mixed endings, directories, modes and links");

	for (const frame of ["", "\n", "-1\na", "0\nx", "1\né", "2\nx", "65537\n" + "x".repeat(65537)]) {
		await assert.rejects(runBloodBinary(writer, [], frame), /Blood bwrite failed: 101/);
	}
	const controller = new AbortController();
	const handle = await open(join(cwd, "cancelled"), "wx+");
	try {
		const content = "x".repeat(65536);
		const pending = stageBloodFile(handle, { binary: writer, input: "65536\n" + content }, content, controller.signal);
		controller.abort();
		await assert.rejects(pending, /abort/i);
	} finally {
		await handle.close();
	}
	console.log("PASS abort after native writer launch");
	const stage = { binary: writer, input: "3\nnew" };
	await assert.rejects(writeFileAtomic(file, "new", undefined, { stage: { binary: writer, input: "4\nnew" } }),
		/Blood bwrite failed: 101/);
	// Exit without consuming the pending write: EPIPE must not mask the producer's status.
	const earlyExit = join(cwd, "early-exit");
	await writeFile(earlyExit, "#!/bin/sh\nexit 23\n", { mode: 0o700 });
	await assert.rejects(writeFileAtomic(file, "new", undefined, {
		stage: { binary: earlyExit, input: "x".repeat(1024 * 1024) },
	}), /Blood early-exit failed: 23/);
	for (const content of ["", "ne", "newer", "bad"]) {
		await assert.rejects(writeFileAtomic(file, content, undefined, { stage }), /differs from preview/);
	}
	await assert.rejects(writeFileAtomic(file, "new", undefined, { stage, original: Buffer.from("stale") }),
		/changed during editing/);
	await assert.rejects(put("\ud800"), /malformed Unicode/);
	await assert.rejects(replace("tail", "\udc00"), /malformed Unicode/);
	assert.equal(await readFile(file, "utf8"), expected);
	console.log("PASS malformed frames, wrong output, malformed Unicode and stale source leave the file intact");

	process.env.BLOODBORNE_BWRITE = missing;
	process.env.BLOODBORNE_SPLICE = missing;
	await assert.rejects(put("new", alias), /ENOENT/);
	await assert.rejects(replace("tail", "oops"), /ENOENT/);
	assert.equal(await readFile(file, "utf8"), expected);
	const dangling = join(cwd, "dangling");
	await symlink("absent", dangling);
	await assert.rejects(put("new", dangling), /ENOENT/);
	await assert.rejects(lstat(join(cwd, "absent")), /ENOENT/);
	assert((await lstat(dangling)).isSymbolicLink());
	assert.deepEqual((await readdir(cwd)).filter(name => name.startsWith(".bloodborne-tmp-")), []);
	console.log("PASS missing native programs fail closed, including dangling links, with no temporary files");

	// Only out-of-budget inputs, stock Pi and custom adapters bypass the missing native programs.
	const large = "x".repeat(65536) + "y";
	await put(large);
	await replace("y", "z");
	assert.equal(await readFile(file, "utf8"), large.slice(0, -1) + "z");
	await writeFile(file, "small");
	await replace("small", large);
	assert.equal(await readFile(file, "utf8"), large);
	const edits = Array.from({ length: 33 }, (_, i) => ({ oldText: `[${i}]`, newText: "." }));
	await writeFile(file, edits.map(edit => edit.oldText).join(""));
	await edit.execute("many", { path: file, edits });
	assert.equal(await readFile(file, "utf8"), ".".repeat(33));
	let remote = "remote";
	const operations = {
		mkdir: async () => {}, access: async () => {}, readFile: async () => Buffer.from(remote),
		writeFile: async (_path, text) => { remote = text; },
	};
	await createWriteTool(cwd, { operations }).execute("remote", { path: file, content: "adapter" });
	await createEditTool(cwd, { operations }).execute("remote", { path: file, edits: [{ oldText: "adapter", newText: "done" }] });
	assert.equal(remote, "done");
	process.env.BLOODBORNE = "0";
	await put("pi");
	await replace("pi", "stock");
	assert.equal(await readFile(file, "utf8"), "stock");
	console.log("PASS size and edit-count fallback, custom adapters and stock Pi isolation");

	process.env.BLOODBORNE = "1";
	process.env.BLOODBORNE_BWRITE = writer;
	process.env.BLOODBORNE_SPLICE = splice;
	await put("linked", dangling);
	assert((await lstat(dangling)).isSymbolicLink());
	assert.equal(await readFile(join(cwd, "absent"), "utf8"), "linked");
	await Promise.all([put("first", alias), replace("first", "second")]);
	assert.equal(await readFile(file, "utf8"), "second");
	console.log("PASS write through dangling link and serialized write/edit via aliases");
} finally {
	await rm(cwd, { recursive: true, force: true });
}
