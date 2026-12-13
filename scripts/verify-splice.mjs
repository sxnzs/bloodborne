// Compare the trusted Blood assembler to Pi's reference without modifying user files.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runBloodBinary, spliceBlood } from "../packages/coding-agent/dist/core/blood-native.js";
import { applyReplacementsToOriginal, normalizeToLF } from "../packages/coding-agent/dist/core/tools/edit-diff.js";
import { createEditTool } from "../packages/coding-agent/dist/core/tools/edit.js";

const directory = resolve(".artifacts/dream");
const edit = (matchIndex, matchLength, newText) => ({ matchIndex, matchLength, newText });
let tested = 0;
for (const first of ["", "x", "𐍈λ", "ﬃ", "e\u0301", "Ａ m² ", "a\r"]) {
	for (const ending of ["", "\n", "\r", "\r\n", "\r\nz\n", "\n\n", "\rz\r\n"]) {
		for (const newText of ["", "x", "\n", "𐍈\ny", "\n\n"]) {
			const original = `${first}X${ending}Z`;
			const edits = [edit(first.length, 1, newText), edit(normalizeToLF(original).length - 1, 1, "z\nq")];
			const expected = applyReplacementsToOriginal(original, edits);
			assert.equal(await spliceBlood(directory, original, edits), expected, JSON.stringify({ original, edits }));
			tested++;
		}
	}
}
console.log(`PASS ${tested} differential splices: CR, LF, CRLF, mixed endings, adjacent edits, deletions, Unicode`);
for (const source of ["a\r\n𐍈λ\nb\rc", "a\r𐍈\rλ\r", "\n\r\nλ\r\r\n", "e\u0301\r\nm²"]) {
	const text = normalizeToLF(source);
	const boundaries = [0];
	for (const scalar of text) boundaries.push(boundaries.at(-1) + scalar.length);
	for (const start of boundaries) {
		for (const end of boundaries.filter((offset) => offset > start)) {
			const edits = [edit(start, end - start, "x\ny")];
			const assembled = await spliceBlood(directory, source, edits);
			assert.equal(assembled, applyReplacementsToOriginal(source, edits));
			assert.equal(normalizeToLF(assembled), `${text.slice(0, start)}x\ny${text.slice(end)}`);
		}
	}
}
console.log("PASS all scalar-aligned nonempty ranges across four mixed-ending files, including multiline replacements");
for (const frame of ["", "1\nx", "1\nx0\n0\n1\na", "4\n𐍈1\n1\n0\n", "1\nx0\n2\n0\n", "2\nxy0\n2\n0\n1\n1\n0\n", "1\nx0\n1\n2\na"]) {
	await assert.rejects(runBloodBinary(join(directory, "splice"), [], frame), /splice failed/);
}
console.log("PASS 7 malformed frames including a split surrogate and overlapping spans");
const controller = new AbortController();
const interrupted = spliceBlood(directory, "a".repeat(65536), [edit(65535, 1, "b")], controller.signal);
controller.abort();
await assert.rejects(interrupted, /ABORT_ERR|abort/i);
console.log("PASS abort after native assembler launch yields no result");
const cwd = await mkdtemp(join(tmpdir(), "dream-splice-"));
const file = join(cwd, "fixture.ts");
process.env.BLOODBORNE = "1";
process.env.BLOODBORNE_DREAM_DIR = directory;
process.env.BLOODBORNE_DREAM_FILE = file;
const original = '\ufeff𐍈\r\nconst title = "Ａ", unit = "m²";\r\nend\n';
const input = { path: "fixture.ts", edits: [{ oldText: '"A"', newText: '"New"' }, { oldText: "end", newText: "x\ny" }] };
try {
	const tool = createEditTool(cwd);
	await writeFile(file, original);
	await tool.execute("direct", input);
	assert.deepEqual(await readFile(file), Buffer.from('\ufeff𐍈\r\nconst title = "New", unit = "m²";\r\nx\ny\n'));
	await writeFile(file, original);
	process.env.BLOODBORNE_DREAM_DIR = join(cwd, "missing");
	await assert.rejects(tool.execute("missing", input), /splice failed|ENOENT/);
	assert.deepEqual(await readFile(file), Buffer.from(original));
	console.log("PASS direct edit preserves BOM, mixed line endings and m²; missing native assembler stops without writing");
} finally {
	await rm(cwd, { recursive: true, force: true });
}
