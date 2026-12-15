import {
	accessSync,
	chmodSync,
	constants,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionAPI, ExtensionToolContext } from "../../src/core/extensions/types.ts";
import { buildSystemPrompt } from "../../src/core/system-prompt.ts";
import { writeFileAtomic } from "../../src/core/tools/atomic-write.ts";
import { registerBlood } from "../../src/extensions/codemode/blood.ts";
import {
	BLOOD_CLI_NAMES,
	callNestedBloodCli,
	commandArgs,
	createBloodCliToolDefinitions,
	sampleSection,
} from "../../src/extensions/codemode/blood-cli.ts";
import { createCodemodeExtension } from "../../src/extensions/codemode/index.ts";
import { createCodemodeSection } from "../../src/extensions/codemode/tool.ts";
import { createHarness, getToolResult } from "./harness.ts";

const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
const hasBloodBinaries = BLOOD_CLI_NAMES.every((name) => {
	try {
		accessSync(join(binDir, name), constants.X_OK);
		return true;
	} catch {
		return false;
	}
});
const checkoutBloodc = resolve(import.meta.dirname, "../../../../compiler/target/release/bloodc");
const bloodcPath = process.env.BLOODBORNE_BLOODC ?? checkoutBloodc;
const hasBloodc = (() => {
	try {
		accessSync(bloodcPath, constants.X_OK);
		return true;
	} catch {
		return false;
	}
})();

describe("commandArgs", () => {
	it("prepends mandatory safety flags", () => {
		expect(commandArgs("bgrep", ["-n", "TODO", "."])).toEqual(["--no-config", "-n", "TODO", "."]);
		expect(commandArgs("bdu", ["--json", "."])).toEqual(["--no-tui", "--json", "."]);
		expect(commandArgs("bawk", ["{print $1}", "a.txt"])).toEqual(["-safe", "{print $1}", "a.txt"]);
		expect(commandArgs("bfd", ["-e", "ts", "."])).toEqual(["-e", "ts", "."]);
		expect(commandArgs("bjq", ["-r", ".name", "package.json"])).toEqual(["-r", ".name", "package.json"]);
	});

	it.each(BLOOD_CLI_NAMES)("blocks --self-update on %s before --", (name) => {
		expect(() => commandArgs(name, ["--self-update"])).toThrow(/Self-update is disabled/);
		expect(() => commandArgs(name, ["--self-update=0.2.0"])).toThrow(/Self-update is disabled/);
	});

	it("blocks dangerous bfd and bdu flags before --", () => {
		for (const args of [
			["-x", "echo"],
			["-Hx", "echo"],
			["-X", "echo"],
			["-l"],
			["--exec", "echo"],
			["--exec-batch", "echo"],
			["--list-details"],
		]) {
			expect(() => commandArgs("bfd", args)).toThrow(/execution is disabled/);
		}
		for (const args of [
			["-o", "out.json"],
			["-ao", "out.json"],
			["--export-json", "out.json"],
			["--export-json=out.json"],
		]) {
			expect(() => commandArgs("bdu", args)).toThrow(/export is disabled/);
		}
	});

	it("allows flag-like positional arguments after --", () => {
		expect(commandArgs("bfd", ["--", "-x"])).toEqual(["--", "-x"]);
		expect(commandArgs("bfd", ["--", "--exec"])).toEqual(["--", "--exec"]);
		expect(commandArgs("bdu", ["--", "-old"])).toEqual(["--no-tui", "--", "-old"]);
		expect(commandArgs("bgrep", ["--", "--self-update", "file.txt"])).toEqual([
			"--no-config",
			"--",
			"--self-update",
			"file.txt",
		]);
		expect(commandArgs("bjq", ["--", "--self-update"])).toEqual(["--", "--self-update"]);
	});

	it("allows attached values on value-taking short options", () => {
		expect(commandArgs("bfd", ["-tx", ".", "src"])).toEqual(["-tx", ".", "src"]);
		expect(commandArgs("bfd", ["-exml", ".", "src"])).toEqual(["-exml", ".", "src"]);
		expect(commandArgs("bfd", ["-E*.xml", ".", "src"])).toEqual(["-E*.xml", ".", "src"]);
		expect(commandArgs("bdu", ["-Efoo", "."])).toEqual(["--no-tui", "-Efoo", "."]);
		expect(() => commandArgs("bdu", ["-oout.json", "."])).toThrow(/export is disabled/);
	});
});

describe("sampleSection", () => {
	it("clips overlong multi-byte UTF-8 lines on a byte boundary without splitting code points", () => {
		const line = "é".repeat(20);
		const clipped = sampleSection("Matches:", line, 5, 11);
		const previewLine = clipped.split("\n")[1];
		expect(previewLine).toBe(`${"é".repeat(5)}...`);
		expect(Buffer.byteLength(previewLine.slice(0, -3), "utf8")).toBeLessThanOrEqual(11);
		expect(clipped).toContain("[sample clipped; 1 lines returned by tool]");
	});
});

describe("callNestedBloodCli", () => {
	function makeContext(result: {
		output: string;
		exit_code: number;
		truncated?: boolean;
		isError: boolean;
	}): ExtensionToolContext {
		return {
			tools: [
				{
					name: "bgrep",
					description: "bgrep",
					parameters: { type: "object", properties: { args: { type: "array" }, stdin: { type: "string" } } },
					outputSchema: { type: "object" },
				},
			],
			executeTool: async () => ({
				result: {
					content: [{ type: "text", text: result.output }],
					details: {},
					structuredContent: {
						output: result.output,
						exit_code: result.exit_code,
						truncated: result.truncated ?? false,
					},
				},
				isError: result.isError,
			}),
		} as unknown as ExtensionToolContext;
	}

	it("returns empty string on clean bgrep no-match exit 1", async () => {
		const ctx = makeContext({ output: "", exit_code: 1, isError: false });
		await expect(callNestedBloodCli(ctx, "bgrep", ["absent", "."], undefined)).resolves.toBe("");
	});

	it("propagates bgrep exit 1 errors instead of swallowing them as empty", async () => {
		const ctx = makeContext({ output: "permission denied", exit_code: 1, isError: true });
		await expect(callNestedBloodCli(ctx, "bgrep", ["needle", "."], undefined)).rejects.toThrow(
			/bgrep: permission denied/,
		);
	});
});

describe("registerBlood", () => {
	const previousBinDir = process.env.BLOODBORNE_BIN_DIR;
	const previousBloodc = process.env.BLOODBORNE_BLOODC;

	afterEach(() => {
		if (previousBinDir === undefined) delete process.env.BLOODBORNE_BIN_DIR;
		else process.env.BLOODBORNE_BIN_DIR = previousBinDir;
		if (previousBloodc === undefined) delete process.env.BLOODBORNE_BLOODC;
		else process.env.BLOODBORNE_BLOODC = previousBloodc;
	});

	it("reads BLOODBORNE_BIN_DIR at registration time and skips validating it when assets.compiler is provided", () => {
		delete process.env.BLOODBORNE_BLOODC;
		process.env.BLOODBORNE_BIN_DIR = "relative/path";
		const api = {
			registerTool() {},
			on() {},
			registerCommand() {},
		} as unknown as ExtensionAPI;
		expect(() => registerBlood(api)).toThrow(/BLOODBORNE_BIN_DIR must be an absolute path/);
		expect(() => registerBlood(api, { compiler: "/abs/bloodc" })).not.toThrow();
	});
});

describe("Bloodborne tool defaults", () => {
	const previousBloodborne = process.env.BLOODBORNE;
	const previousBloodc = process.env.BLOODBORNE_BLOODC;
	const previousCompact = process.env.BLOODBORNE_COMPACT;

	afterEach(() => {
		if (previousBloodborne === undefined) delete process.env.BLOODBORNE;
		else process.env.BLOODBORNE = previousBloodborne;
		if (previousBloodc === undefined) delete process.env.BLOODBORNE_BLOODC;
		else process.env.BLOODBORNE_BLOODC = previousBloodc;
		if (previousCompact === undefined) delete process.env.BLOODBORNE_COMPACT;
		else process.env.BLOODBORNE_COMPACT = previousCompact;
	});

	it("replaces grep/find/ls with the five Blood CLI tools, blood_scout, and codemode while keeping blood VM opt-in when BLOODBORNE=1", async () => {
		process.env.BLOODBORNE = "1";
		const harness = await createHarness({
			extensionFactories: [createCodemodeExtension()],
		});
		try {
			const active = harness.session.getActiveToolNames();
			const all = harness.session.getAllTools().map((tool) => tool.name);
			for (const name of ["read", "bash", "edit", "write", ...BLOOD_CLI_NAMES, "blood_scout", "codemode"]) {
				expect(active).toContain(name);
			}
			for (const legacy of ["grep", "find", "ls"]) {
				expect(all).not.toContain(legacy);
			}
			// Experimental blood VM stays opt-in so default prompts stay lean.
			expect(all).toContain("blood");
			expect(active).not.toContain("blood");
			// System prompt omits the bash ls/rg/find fallback and deduplicates the shared Blood CLI guideline.
			const prompt = buildSystemPrompt({
				selectedTools: active,
				toolSnippets: Object.fromEntries(
					Object.entries(createBloodCliToolDefinitions()).map(([name, def]) => [name, def.promptSnippet ?? ""]),
				),
				toolGuidelines: Object.fromEntries(
					Object.entries(createBloodCliToolDefinitions()).map(([name, def]) => [name, def.promptGuidelines ?? []]),
				),
				cwd: harness.tempDir,
			});
			expect(prompt).not.toContain("Use bash for file operations like ls, rg, find");
			expect(prompt.match(/Use Blood CLI tools \(bgrep, bfd, bdu, bjq, bawk\)/g)?.length).toBe(1);

			// Compact mode keeps blood_cli discoverable inside the codemode section.
			const section = createCodemodeSection(
				harness.session.getAllTools(),
				new Set(active),
				"on",
				2000,
				new Set<string>(BLOOD_CLI_NAMES),
			);
			expect(section).toContain("blood_cli");
			expect(section).toContain("bgrep");
		} finally {
			harness.cleanup();
		}
	});

	it("leaves stock Pi tools unchanged when BLOODBORNE is unset", async () => {
		delete process.env.BLOODBORNE;
		const harness = await createHarness({
			extensionFactories: [createCodemodeExtension()],
		});
		try {
			const active = harness.session.getActiveToolNames();
			const all = harness.session.getAllTools().map((tool) => tool.name);
			for (const legacy of ["grep", "find", "ls"]) {
				expect(all).toContain(legacy);
			}
			for (const bloodTool of [...BLOOD_CLI_NAMES, "blood_scout", "blood", "codemode"]) {
				expect(active).not.toContain(bloodTool);
			}
		} finally {
			harness.cleanup();
		}
	});

	it.skipIf(!hasBloodBinaries)(
		"runs all five native Blood tools in parallel via codemode and traces symbols via pure-TS blood_scout without bloodc",
		async () => {
			process.env.BLOODBORNE = "1";
			// Point bloodc at a nonexistent path to prove native Blood tools and blood_scout need no VM.
			process.env.BLOODBORNE_BLOODC = "/nonexistent/bloodc";
			const calls: string[] = [];
			let denyBgrep = false;
			const harness = await createHarness({
				extensionFactories: [
					createCodemodeExtension(),
					(pi) => {
						pi.on("tool_call", (event) => {
							calls.push(event.toolName);
							if (denyBgrep && event.toolName === "bgrep") {
								return { block: true, reason: "bgrep blocked by test" };
							}
							return undefined;
						});
					},
				],
			});
			try {
				mkdirSync(join(harness.tempDir, "src", "tests"), { recursive: true });
				writeFileSync(
					join(harness.tempDir, "src", "users.ts"),
					"export function lookupUser(id: number) {\n  return id * 2;\n}\n",
				);
				writeFileSync(join(harness.tempDir, "src", "a0.test.ts"), "function lookupUser() {\n  return 'mock';\n}\n");
				writeFileSync(join(harness.tempDir, "src", "tests", "users.ts"), "assert(lookupUser(21) === 42);\n");
				writeFileSync(join(harness.tempDir, "src", "caller.ts"), "const n = lookupUser(1);\n");
				writeFileSync(join(harness.tempDir, "src", "fallback-only.ts"), "// no whole word\n");
				writeFileSync(join(harness.tempDir, "package.json"), '{"name":"blood-fixture"}\n');

				// 1. Parallel execution of all five native Blood tools through codemode without Bash.
				const code = `
					const [grep, files, disk, pkg, sum] = await Promise.all([
						tools.bgrep({ args: ["lookupUser", "src/users.ts"] }),
						tools.bfd({ args: ["-e", "ts", ".", "src"] }),
						tools.bdu({ args: ["--json", "--top", "0", "src"] }),
						tools.bjq({ args: ["-r", ".name", "package.json"] }),
						tools.bawk({ args: ["{s+=$1} END {print s}"], stdin: "20\\n22" }),
					]);
					if (![grep, files, disk, pkg, sum].every(r => r.exit_code === 0 && !r.truncated)) {
						throw Error("CLI tool failed");
					}
					return JSON.stringify({
						name: pkg.output.trim(),
						sum: sum.output.trim(),
						bytes: JSON.parse(disk.output).apparent_bytes > 0,
						found: grep.output.includes("lookupUser") && files.output.includes("users.ts"),
					});
				`;
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Inspect workspace.");
				const codemodeRes = getToolResult(harness, "codemode");
				const codemodeText = codemodeRes.content.map((item) => (item.type === "text" ? item.text : "")).join("");
				expect(codemodeRes.isError).toBe(false);
				expect(codemodeText).toContain('"name":"blood-fixture","sum":"42","bytes":true,"found":true');
				expect(calls).not.toContain("bash");
				expect(calls.sort()).toEqual(["codemode", ...BLOOD_CLI_NAMES].sort());

				// 2. Pure-TS parallel blood_scout finds production definition over test doubles + callers + tests.
				calls.length = 0;
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("blood_scout", { symbol: "lookupUser", path: "src" })], {
						stopReason: "toolUse",
					}),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Scout lookupUser.");
				const scoutRes = getToolResult(harness, "blood_scout");
				const scoutText = scoutRes.content[0].type === "text" ? scoutRes.content[0].text : "";
				expect(scoutRes.isError).toBe(false);
				expect(scoutText).toContain("Possible definitions:");
				expect(scoutText).toContain("users.ts:1:export function lookupUser");
				expect(scoutText).toContain("caller.ts:1:const n = lookupUser(1);");
				expect(scoutText).toContain("Test paths:");
				expect(scoutText).toContain("a0.test.ts:1:function lookupUser");
				expect(calls).toEqual(["blood_scout", "bgrep", "bgrep", "bgrep"]);

				// 3. Filename fallback via bfd when symbol has no whole-word hits.
				calls.length = 0;
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("blood_scout", { symbol: "fallback", path: "src" })], {
						stopReason: "toolUse",
					}),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Scout fallback.");
				const fallbackFirst = getToolResult(harness, "blood_scout").content[0];
				const fallbackText = fallbackFirst.type === "text" ? fallbackFirst.text : "";
				expect(fallbackText).toContain("No whole-word hits.");
				expect(fallbackText).toContain("fallback-only.ts");
				expect(calls).toEqual(["blood_scout", "bgrep", "bgrep", "bfd"]);

				// 4. Nested permission denial blocks blood_scout cleanly.
				calls.length = 0;
				denyBgrep = true;
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("blood_scout", { symbol: "lookupUser", path: "src" })], {
						stopReason: "toolUse",
					}),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Scout while blocked.");
				const denied = getToolResult(harness, "blood_scout");
				expect(denied.isError).toBe(true);
				expect(denied.content[0].type === "text" ? denied.content[0].text : "").toContain("bgrep blocked by test");
			} finally {
				harness.cleanup();
			}
		},
	);

	it("reports an actionable error when a Blood binary is missing", async () => {
		const definitions = createBloodCliToolDefinitions({ binDir: "/nonexistent/blood-bin" });
		const ctx = { cwd: process.cwd() } as unknown as ExtensionToolContext;
		await expect(definitions.bgrep.execute("1", { args: ["x", "."] }, undefined, undefined, ctx)).rejects.toThrow(
			/Blood binary not found: \/nonexistent\/blood-bin\/bgrep \(check BLOODBORNE_BIN_DIR or ~\/\.local\/bin\)/,
		);
	});

	it.skipIf(!hasBloodc)(
		"allows Blood VM read_file and read_lines through nested read with capability and permission checks",
		async () => {
			process.env.BLOODBORNE = "1";
			process.env.BLOODBORNE_BLOODC = bloodcPath;
			const calls: string[] = [];
			let blockRead = false;
			const harness = await createHarness({
				extensionFactories: [
					createCodemodeExtension(),
					(pi) => {
						pi.on("tool_call", (event) => {
							calls.push(event.toolName);
							if (blockRead && event.toolName === "read") {
								return { block: true, reason: "read blocked by test" };
							}
							return undefined;
						});
					},
				],
			});
			try {
				harness.session.setActiveToolsByName([...harness.session.getActiveToolNames(), "blood"]);
				writeFileSync(join(harness.tempDir, "notes.txt"), "alpha\nbeta\ngamma\ndelta\n");
				const source = 'fn main() needs { Tools, Output } { print(read_lines("notes.txt", "2", "2")) }';

				// 1. Read works when allowed.
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("blood", { source, allow: ["read"] })], { stopReason: "toolUse" }),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Read lines 2-3.");
				const ok = getToolResult(harness, "blood");
				expect(ok.isError).toBe(false);
				expect(ok.content[0].type === "text" ? ok.content[0].text : "").toContain("beta\ngamma");
				expect(calls).toEqual(["blood", "read"]);

				// 2. Capability denial stops before dispatch when read is not in allow.
				calls.length = 0;
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("blood", { source, allow: ["bgrep"] })], { stopReason: "toolUse" }),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Read without capability.");
				const deniedCap = getToolResult(harness, "blood");
				expect(deniedCap.isError).toBe(true);
				expect(deniedCap.content[0].type === "text" ? deniedCap.content[0].text : "").toContain(
					"capability denied: read",
				);
				expect(calls).toEqual(["blood"]);

				// 3. Nested tool_call permission hook blocks read cleanly.
				calls.length = 0;
				blockRead = true;
				harness.setResponses([
					fauxAssistantMessage([fauxToolCall("blood", { source, allow: ["read"] })], { stopReason: "toolUse" }),
					fauxAssistantMessage("done"),
				]);
				await harness.session.prompt("Read while blocked.");
				const blocked = getToolResult(harness, "blood");
				expect(blocked.isError).toBe(true);
				expect(blocked.content[0].type === "text" ? blocked.content[0].text : "").toContain("read blocked by test");
				expect(calls).toEqual(["blood", "read"]);
			} finally {
				harness.cleanup();
			}
		},
	);
});

describe("writeFileAtomic", () => {
	it("writes atomically, preserves file mode and symlinks, and leaves no temp files behind", async () => {
		const harness = await createHarness({});
		try {
			const file = join(harness.tempDir, "target.sh");
			writeFileSync(file, "old\n");
			chmodSync(file, 0o751);

			await writeFileAtomic(file, "new\n");
			expect(readFileSync(file, "utf8")).toBe("new\n");
			expect(lstatSync(file).mode & 0o777).toBe(0o751);

			const link = join(harness.tempDir, "link.sh");
			symlinkSync(file, link);
			await writeFileAtomic(link, "through-link\n");
			expect(lstatSync(link).isSymbolicLink()).toBe(true);
			expect(readFileSync(file, "utf8")).toBe("through-link\n");

			const controller = new AbortController();
			controller.abort();
			await expect(writeFileAtomic(file, "aborted\n", controller.signal)).rejects.toThrow(/Operation aborted/);
			expect(readFileSync(file, "utf8")).toBe("through-link\n");

			const leftovers = readdirSync(harness.tempDir).filter((name) => name.startsWith(".bloodborne-tmp-"));
			expect(leftovers).toEqual([]);
		} finally {
			harness.cleanup();
		}
	});
});
