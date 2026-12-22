// Compare the checkout's native range reader against Pi on the same local files, without a model.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getBloodReader, runBloodBinary } from "../packages/coding-agent/dist/core/blood-native.js";
import { createReadTool } from "../packages/coding-agent/dist/core/tools/read.js";
import { DEFAULT_MAX_BYTES } from "../packages/coding-agent/dist/core/tools/truncate.js";

const reader = resolve(".artifacts/dream/bread");
delete process.env.BLOODBORNE_BREAD;
const library = getBloodReader();
const cwd = await mkdtemp(join(tmpdir(), "bloodborne-read-"));
const tool = createReadTool(cwd);
const path = "fixture.txt";
const file = join(cwd, path);
let comparisons = 0;
try {
	// With the preload installed any unintended executable launch must fail.
	process.env.BLOODBORNE_BREAD = library ? join(cwd, "missing") : reader;
	for (const text of [
		"alpha\nbeta\ngamma", "\n", "\n\nlast\n", "\ufeffλ\r\n𐍈\r\n\nend\r", "before\0after\n",
		"\n".repeat(2001), "λ".repeat(DEFAULT_MAX_BYTES / 2), "\n".repeat(DEFAULT_MAX_BYTES),
		"x".repeat(31) + "\n\n" + "y".repeat(30) + "\nλ\r\nend", "a".repeat(31) + "𐍈" + "\n".repeat(65),
	]) {
		await writeFile(file, text);
		const lines = text.split("\n");
		for (const offset of new Set([1, Math.min(2, lines.length), lines.length])) {
			for (const limit of [undefined, 0, 1, 2, Number.MAX_SAFE_INTEGER]) {
				const input = { path, offset, limit };
				process.env.BLOODBORNE = "0";
				const pi = await tool.execute("pi", input);
				process.env.BLOODBORNE = "1";
				const native = await tool.execute("bloodborne", input);
				assert.deepEqual(native.content, pi.content);
				assert.deepEqual(native.details, pi.details);
				if (!native.details?.truncation) {
					const end = limit === undefined ? undefined : offset - 1 + limit;
					assert.equal(native.structuredContent, lines.slice(offset - 1, end).join("\n"));
				}
				comparisons++;
			}
		}
		await assert.rejects(tool.execute("past", { path, offset: lines.length + 1 }), /beyond end of file/);
	}
	console.log(`PASS ${comparisons} bread ${library ? "library" : "executable"} comparisons: ranges, empty lines, BOM, Unicode, CRLF, NUL and output limits`);

	// A missing binary must surface on eligible reads. Other paths must never need it.
	process.env.BLOODBORNE_BREAD = join(cwd, "missing");
	await writeFile(file, "first\nlast");
	if (!library) await assert.rejects(tool.execute("missing", { path }), /ENOENT/);
	process.env.BLOODBORNE = "0";
	const stock = await tool.execute("stock", { path, limit: 1 });
	assert.equal(stock.structuredContent, stock.content[0].text);
	process.env.BLOODBORNE = "1";
	await writeFile(file, "first\n" + "x".repeat(DEFAULT_MAX_BYTES));
	assert.equal((await tool.execute("large", { path, limit: 1 })).structuredContent, "first");
	await writeFile(file, Buffer.from([0x61, 0xff]));
	assert.equal((await tool.execute("invalid", { path })).structuredContent, "a\ufffd");
	await writeFile(file, "");
	assert.equal((await tool.execute("empty", { path })).structuredContent, "");
	console.log("PASS stock Pi isolation, streamed large files, invalid UTF-8 and empty files");
	if (library) {
		const encode = (s) => new TextEncoder().encode(s).buffer;
		for (const bad of [null, "text", new Uint8Array(10), new SharedArrayBuffer(10), new ArrayBuffer(51211)]) {
			assert.throws(() => library(bad), /Invalid bread input/);
		}
		const detached = new ArrayBuffer(10);
		structuredClone(detached, { transfer: [detached] });
		assert.throws(() => library(detached), /Invalid bread input/);
		assert.equal(library(encode("0000000001a\0b\nc")), "2\na\0b");
		// Both boundaries in a single dense block, including the high bit, then the scalar tail.
		const text = "\n".repeat(64) + "x\ny";
		for (let start = 0; start <= 65; start++) {
			for (const limit of [1, 2, 31, 32, 33]) {
				const input = String(start).padStart(5, "0") + String(limit).padStart(5, "0") + text;
				assert.equal(library(encode(input)), "66\n" + text.split("\n").slice(start, start + limit).join("\n"));
			}
		}
		console.log("PASS native buffer checks and 330 range boundaries across 32-byte blocks");
	}

	for (const frame of ["", "0000-00001abc", "000010000x", "0000000001" + "x".repeat(DEFAULT_MAX_BYTES + 1)]) {
		if (library) assert.throws(() => library(new TextEncoder().encode(frame).buffer), /bread (failed|input)/);
		else await assert.rejects(runBloodBinary(reader, [], frame), /Blood bread failed: 101/);
	}
	await writeFile(file, "x".repeat(DEFAULT_MAX_BYTES));
	const controller = new AbortController();
	const pending = library ? tool.execute("abort", { path }, controller.signal)
		: runBloodBinary(reader, [], "0000000001" + "x".repeat(DEFAULT_MAX_BYTES), controller.signal);
	controller.abort();
	await assert.rejects(pending, /ABORT_ERR|abort/i);
	console.log("PASS malformed inputs and cancellation");
} finally {
	await rm(cwd, { recursive: true, force: true });
}
