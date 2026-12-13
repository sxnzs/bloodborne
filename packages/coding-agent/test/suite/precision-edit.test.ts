import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { applyPatch } from "diff";
import { describe, expect, it, vi } from "vitest";
import { createEditTool, type EditToolDetails } from "../../src/core/tools/edit.ts";
import { applyEditsToNormalizedContent, computeEditsDiff } from "../../src/core/tools/edit-diff.ts";
import { createCodemodeExtension } from "../../src/extensions/codemode/index.ts";
import { createHarness, getToolResult } from "./harness.ts";

describe("precision edits", () => {
	for (const route of ["edit", "codemode"]) {
		it.each(["A", "Ａ"])(`${route} preserves the unit when renaming %s`, async (title) => {
			const original = `const title = "${title}", unit = "m²";\n`;
			const expected = 'const title = "New", unit = "m²";\n';
			const input = { path: "fixture.ts", edits: [{ oldText: '"A"', newText: '"New"' }] };
			const calls: string[] = [];
			const results: EditToolDetails[] = [];
			const harness = await createHarness({
				initialActiveToolNames: ["edit", "codemode"],
				extensionFactories: [
					createCodemodeExtension(),
					(pi) => {
						pi.on("tool_call", (event) => {
							calls.push(event.toolName);
							if (event.toolName === "edit" && event.input.path !== input.path) {
								return { block: true, reason: "Outside fixture" };
							}
							return undefined;
						});
						pi.on("tool_result", (event) => {
							if (event.toolName === "edit") results.push(event.details as EditToolDetails);
						});
					},
				],
			});
			try {
				const file = join(harness.tempDir, input.path);
				writeFileSync(file, original);
				const preview = await computeEditsDiff(input.path, input.edits, harness.tempDir);
				const args = route === "edit" ? input : { code: `return await tools.edit(${JSON.stringify(input)})` };
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall(route, args)], { stopReason: "toolUse" }),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Rename the title only.");
				expect(getToolResult(harness, route).isError).toBeFalsy();
				expect(calls).toEqual(route === "edit" ? ["edit"] : ["codemode", "edit"]);
				expect(results).toHaveLength(1);
				expect.soft(readFileSync(file, "utf8")).toBe(expected);
				const diff = `-1 ${original}+1 ${expected.trimEnd()}`;
				expect.soft(preview).toEqual({ firstChangedLine: 1, diff });
				expect.soft(results[0].diff).toBe(diff);
				expect(applyPatch(original, results[0].patch)).toBe(expected);
			} finally {
				harness.cleanup();
			}
		});
	}

	it.each([
		{ initial: Buffer.from("Ａ"), error: /changed during editing/ },
		{ initial: Buffer.from([0x41, 0xff]), error: /non-UTF-8/ },
	])("does not write when the source is unsafe: $error", async ({ initial, error }) => {
		const writeFile = vi.fn(async () => {});
		const tool = createEditTool(process.cwd(), {
			operations: {
				access: async () => {},
				readFile: vi.fn(async () => Buffer.from("competing edit")).mockResolvedValueOnce(initial),
				writeFile,
			},
		});
		await expect(tool.execute("id", { path: "fixture", edits: [{ oldText: "A", newText: "B" }] })).rejects.toThrow(
			error,
		);
		expect(writeFile).not.toHaveBeenCalled();
	});

	it("maps mixed exact and fuzzy spans through expansions, combining marks and trailing spaces", () => {
		const result = applyEditsToNormalizedContent(
			"ﬃ cafe\u0301 Ａ  m²   \n",
			[
				{ oldText: "A", newText: "B" },
				{ oldText: "café", newText: "tea" },
				{ oldText: "m²", newText: "km²" },
			],
			"fixture",
		);
		expect(result.newContent).toBe("ﬃ tea B  km²   \n");
	});

	it.each([
		["ﬃ", "fi"],
		["ＡＡＡ", "AA"],
		["Ａ", "   "],
	])("rejects an unsafe match in %s", (source, oldText) => {
		expect(() => applyEditsToNormalizedContent(source, [{ oldText, newText: "X" }], "fixture")).toThrow();
	});
});
