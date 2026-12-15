// Compare the checkout's native range reader against Pi on the same local files, without a model.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runBloodBinary } from "../packages/coding-agent/dist/core/blood-native.js";
import { createReadTool } from "../packages/coding-agent/dist/core/tools/read.js";
import { DEFAULT_MAX_BYTES } from "../packages/coding-agent/dist/core/tools/truncate.js";

const reader = resolve(".artifacts/dream/bread");
const cwd = await mkdtemp(join(tmpdir(), "bloodborne-read-"));
const tool = createReadTool(cwd);
const path = "fixture.txt";
const file = join(cwd, path);
let comparisons = 0;
try {
	process.env.BLOODBORNE_BREAD = reader;
	for (const text of [
		"alpha\nbeta\ngamma", "\n", "\n\nlast\n", "\ufeffλ\r\n𐍈\r\n\nend\r", "before\0after\n",
		"\n".repeat(2001), "λ".repeat(DEFAULT_MAX_BYTES / 2), "\n".repeat(DEFAULT_MAX_BYTES),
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
	console.log(`PASS ${comparisons} bread comparisons: ranges, empty lines, BOM, Unicode, CRLF, NUL and output limits`);

	// A missing binary must surface on eligible reads. Other paths must never need it.
	process.env.BLOODBORNE_BREAD = join(cwd, "missing");
	await writeFile(file, "first\nlast");
	await assert.rejects(tool.execute("missing", { path }), /ENOENT/);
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
	console.log("PASS missing reader, stock Pi isolation, streamed large files, invalid UTF-8 and empty files");

	for (const frame of ["", "0000-00001abc", "000010000x", "0000000001" + "x".repeat(DEFAULT_MAX_BYTES + 1)]) {
		await assert.rejects(runBloodBinary(reader, [], frame), /bread failed/);
	}
	const controller = new AbortController();
	const pending = runBloodBinary(reader, [], "0000000001" + "x".repeat(DEFAULT_MAX_BYTES), controller.signal);
	controller.abort();
	await assert.rejects(pending, /ABORT_ERR|abort/i);
	console.log("PASS malformed inputs and cancellation");
} finally {
	await rm(cwd, { recursive: true, force: true });
}
