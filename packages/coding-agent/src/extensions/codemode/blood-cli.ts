import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "../../core/extensions/types.ts";
import { truncateHead } from "../../core/tools/truncate.ts";

export const BLOOD_CLI_NAMES = ["bgrep", "bfd", "bdu", "bjq", "bawk"] as const;
export type BloodCliName = (typeof BLOOD_CLI_NAMES)[number];

const SCOUT_TOOLS = ["bgrep", "bfd"] as const;
const SKIP_TEST_DIRS = "!**/{test,tests,__tests__}/**";
const SKIP_TEST_FILES = "!*{.test.,.spec.,_test.,test_}*" as const;
const ONLY_TEST_DIRS = "**/{test,tests,__tests__}/**";
const ONLY_TEST_FILES = "*{.test.,.spec.,_test.,test_}*" as const;

const COMMAND_SNIPPETS: Record<BloodCliName, string> = {
	bgrep: "Search file contents (ripgrep syntax)",
	bfd: "Find files and directories (fd syntax)",
	bdu: "Measure disk usage (non-interactive)",
	bjq: "Query JSON/NDJSON files or stdin (jq syntax)",
	bawk: "Process text fields (safe AWK)",
};

const BLOOD_CLI_GUIDELINE =
	"Use Blood CLI tools (bgrep, bfd, bdu, bjq, bawk) instead of shell grep, rg, find, ls, du, jq, or awk.";

const COMMAND_DESCRIPTIONS: Record<BloodCliName, string> = {
	bgrep: 'Search text with Blood bgrep (ripgrep syntax). Include a path or stdin. Exit 1 = no matches. Example: ["-n","TODO","."].',
	bfd: 'Find files/dirs with Blood bfd (fd syntax, no exec). Supports --tracked for Git index. Example: ["-e","ts",".","src"].',
	bdu: 'Measure disk usage with Blood bdu (non-interactive). Example: ["--top","10","--by-ext","."].',
	bjq: 'Query JSON/NDJSON files or stdin with Blood bjq (jq syntax). Example: ["-r",".name","package.json"].',
	bawk: 'Process files or stdin with safe Blood bawk (AWK -safe). Example: ["{print $1}","data.txt"].',
};

const cliParameters = Type.Object({
	args: Type.Array(Type.String(), {
		description: "Literal CLI arguments. No shell quoting or pipes. Use --help for options.",
	}),
	stdin: Type.Optional(Type.String({ description: "Optional text input, at most 1 MiB." })),
	timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: 60, description: "Seconds, default 60." })),
});

const cliOutputSchema = Type.Object({
	output: Type.String(),
	exit_code: Type.Integer(),
	truncated: Type.Boolean(),
});

const readOnlyAnnotations = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
} as const;

const BFD_VALUE_SHORT_OPTIONS = new Set(["e", "t", "d", "E", "C", "S", "j", "c"]);
const BDU_VALUE_SHORT_OPTIONS = new Set(["d", "j", "E", "f", "t"]);

function hasShortOption(arg: string, forbidden: ReadonlySet<string>, valueTaking: ReadonlySet<string>): boolean {
	if (!arg.startsWith("-") || arg.startsWith("--") || arg.length < 2) return false;
	for (let i = 1; i < arg.length; i++) {
		const flag = arg[i];
		if (forbidden.has(flag)) return true;
		// Remaining characters in this token are the attached value for this option, not further flags.
		if (valueTaking.has(flag)) return false;
	}
	return false;
}

const BFD_FORBIDDEN_SHORT_OPTIONS = new Set(["x", "X", "l"]);
const BDU_FORBIDDEN_SHORT_OPTIONS = new Set(["o"]);

/** Validate options before `--` and prepend safety flags for a Blood CLI tool. */
export function commandArgs(name: BloodCliName, args: readonly string[]): string[] {
	const terminator = args.indexOf("--");
	const options = terminator === -1 ? args : args.slice(0, terminator);
	if (options.some((arg) => /^--self-update(?:=|$)/.test(arg))) {
		throw new Error("Self-update is disabled");
	}
	if (
		name === "bfd" &&
		options.some(
			(arg) =>
				/^--(?:exec(?:-batch)?|list-details)(?:=|$)/.test(arg) ||
				hasShortOption(arg, BFD_FORBIDDEN_SHORT_OPTIONS, BFD_VALUE_SHORT_OPTIONS),
		)
	) {
		throw new Error("bfd command execution is disabled");
	}
	if (name === "bdu") {
		if (
			options.some(
				(arg) =>
					/^--export-json(?:=|$)/.test(arg) ||
					hasShortOption(arg, BDU_FORBIDDEN_SHORT_OPTIONS, BDU_VALUE_SHORT_OPTIONS),
			)
		) {
			throw new Error("bdu file export is disabled");
		}
		return ["--no-tui", ...args];
	}
	if (name === "bawk") return ["-safe", ...args];
	if (name === "bgrep") return ["--no-config", ...args];
	return [...args];
}

/** Create tool definitions for the five native Blood CLI binaries (`bgrep`, `bfd`, `bdu`, `bjq`, `bawk`). */
export function createBloodCliToolDefinitions(options?: {
	binDir?: string;
	getRenderers?: (name: BloodCliName) => Pick<ToolDefinition<any, any>, "renderCall" | "renderResult">;
}): Record<BloodCliName, ToolDefinition> {
	const dir = options?.binDir ?? process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
	if (!isAbsolute(dir)) throw new Error("BLOODBORNE_BIN_DIR must be an absolute path");
	const namespace = {
		name: "blood_cli",
		description: "Native Blood commands. Check exit_code and truncated before piping output.",
	};
	const definitions = {} as Record<BloodCliName, ToolDefinition>;
	for (const name of BLOOD_CLI_NAMES) {
		const description = COMMAND_DESCRIPTIONS[name];
		const executable = join(dir, name);
		definitions[name] = {
			name,
			label: name,
			namespace,
			description,
			promptSnippet: COMMAND_SNIPPETS[name],
			promptGuidelines: [BLOOD_CLI_GUIDELINE],
			parameters: cliParameters,
			outputSchema: cliOutputSchema,
			annotations: readOnlyAnnotations,
			executionMode: "parallel",
			async execute(_id, { args, stdin, timeout = 60 }, signal, _update, ctx) {
				const argv = commandArgs(name, args);
				if (stdin && Buffer.byteLength(stdin) > 1024 * 1024) throw new Error("Blood stdin exceeds 1 MiB");
				const { stdout, stderr, code } = await runBloodCli(executable, argv, ctx.cwd, stdin, timeout, signal);
				const empty = name === "bgrep" && code === 1 && !stderr && !stdout;
				const failed = code !== 0 && !empty;
				const result = truncateHead(stderr ? `${stderr.trimEnd()}\n${stdout}` : stdout);
				const message =
					result.content || (empty ? "No matches" : failed ? `${name} exited ${code}` : "(no output)");
				const text = result.truncated
					? `${message}\n[Output truncated at 2000 lines or 50 KiB. Narrow the query.]`
					: message;
				return {
					content: [{ type: "text", text }],
					details: { truncated: result.truncated, exitCode: code },
					structuredContent: { output: result.content, exit_code: code, truncated: result.truncated },
					isError: failed,
				};
			},
			...options?.getRenderers?.(name),
		};
	}
	return definitions;
}

/** Register the five native Blood CLI binaries (`bgrep`, `bfd`, `bdu`, `bjq`, `bawk`) via direct `execFile`. */
export function registerBloodCliTools(pi: ExtensionAPI, options?: { binDir?: string }): void {
	for (const definition of Object.values(createBloodCliToolDefinitions(options))) {
		pi.registerTool(definition);
	}
}

/** Register pure-TypeScript parallel `blood_scout` backed by nested `bgrep` and `bfd` tool calls. */
export function registerBloodScout(
	pi: ExtensionAPI,
	options: {
		exposure: "direct" | "model-only";
		renderers?: Pick<ToolDefinition<any, any>, "renderCall" | "renderResult">;
	},
): void {
	pi.registerTool({
		name: "blood_scout",
		label: "Blood Scout",
		exposure: options.exposure,
		description:
			"Trace an identifier in a directory using bgrep/bfd. Bounded sample with definitions, callers, and tests; filename fallback. Verify before editing.",
		promptSnippet: "Trace an identifier's definition, callers, and tests in one call",
		promptGuidelines: ["Use blood_scout first to find a symbol's definition, callers and tests in one call."],
		annotations: readOnlyAnnotations,
		executionMode: "parallel",
		parameters: Type.Object({
			symbol: Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$", maxLength: 128 }),
			path: Type.String({
				description: "Directory, e.g. .",
				minLength: 1,
				maxLength: 4096,
				pattern: "^[^\\x00-\\x1f]+$",
			}),
		}),
		prepareLoadout({ callable, declared }) {
			const hidden: string[] = [];
			if (!SCOUT_TOOLS.every((name) => callable.some((tool) => tool.name === name))) {
				hidden.push("blood_scout");
			}
			// In compact mode, omit duplicate CLI tool schemas when codemode or blood is declared.
			if (
				process.env.BLOODBORNE_COMPACT === "1" &&
				declared.some((tool) => tool.name === "codemode" || tool.name === "blood")
			) {
				hidden.push(...BLOOD_CLI_NAMES);
			}
			return hidden.length > 0 ? { hiddenDeclarations: hidden } : undefined;
		},
		reachesTools: () => SCOUT_TOOLS,
		async execute(_id, { symbol, path }, signal, _update, ctx) {
			const common = ["--no-config", "--color", "never", "--sort", "path", "-H", "-n", "-m", "2", "-M", "240"];
			const [code, tests] = await Promise.all([
				callNestedBloodCli(
					ctx,
					"bgrep",
					[...common, "-F", "-w", "-g", SKIP_TEST_DIRS, "-g", SKIP_TEST_FILES, "--", symbol, path],
					signal,
				),
				callNestedBloodCli(
					ctx,
					"bgrep",
					[...common, "-F", "-w", "-g", ONLY_TEST_DIRS, "-g", ONLY_TEST_FILES, "--", symbol, path],
					signal,
				),
			]);
			if (!code && !tests) {
				const paths = await callNestedBloodCli(
					ctx,
					"bfd",
					["--color", "never", "-t", "f", "-F", "-i", "--max-results", "8", "--", symbol, path],
					signal,
				);
				const output = `No whole-word hits.\n${sampleSection("Filename matches:", paths, 8, 1400)}`;
				return { content: [{ type: "text" as const, text: output }], details: { symbol, path } };
			}
			const parts = ["Sample: up to 2 hits/file, 240 columns.\n"];
			if (code) {
				const declaration = `\\b(fn|func|function|class|def|type|interface|struct|enum|const|let|var|trait)\\s+${symbol}\\b`;
				const defs = await callNestedBloodCli(
					ctx,
					"bgrep",
					[...common, "-A", "2", "-g", SKIP_TEST_DIRS, "-g", SKIP_TEST_FILES, "--", declaration, path],
					signal,
				);
				parts.push(sampleSection("Possible definitions:", defs, 9, 1400));
			}
			parts.push(sampleSection("References (may include definitions):", code, 8, 1400));
			parts.push(sampleSection("Test paths:", tests, 5, 1000));
			return { content: [{ type: "text" as const, text: parts.join("") }], details: { symbol, path } };
		},
		...options.renderers,
	});
}

// Profile extensions supply JSON schemas. An argv-only wrapper can silently discard stdin.
export function acceptsStdin(params: object): boolean {
	return (
		"properties" in params &&
		params.properties !== null &&
		typeof params.properties === "object" &&
		"stdin" in params.properties
	);
}

/** Invoke a callable Blood CLI tool wrapper and validate its structured or text response. */
export async function callNestedBloodCli(
	ctx: ExtensionToolContext,
	tool: BloodCliName,
	args: string[],
	signal: AbortSignal | undefined,
	stdin?: string,
): Promise<string> {
	signal?.throwIfAborted();
	const wrapper = ctx.tools.find((candidate) => candidate.name === tool);
	if (!wrapper) throw new Error(`Blood tool not callable: ${tool}`);
	if (stdin !== undefined && !acceptsStdin(wrapper.parameters)) {
		throw new Error(`${tool} does not accept stdin. Use the Bloodborne pipeline wrappers.`);
	}
	const input =
		stdin !== undefined ? { args, stdin, timeout: 30 } : wrapper.outputSchema ? { args, timeout: 30 } : { args };
	const { result, isError } = await ctx.executeTool(tool, input, { signal });
	signal?.throwIfAborted();
	const data = result.structuredContent;
	if (!wrapper.outputSchema && data === undefined) {
		const text = result.content.map((item) => (item.type === "text" ? item.text : "")).join("");
		if (isError) throw new Error(text || `Failed Blood tool: ${tool}`);
		const details: unknown = result.details;
		if (details && typeof details === "object" && "truncated" in details && details.truncated) {
			throw new Error(`Truncated output: ${tool}`);
		}
		if (text === "(no output)" || (tool === "bgrep" && text === "No matches")) return "";
		return text;
	}
	if (
		!data ||
		typeof data !== "object" ||
		!("output" in data) ||
		typeof data.output !== "string" ||
		!("exit_code" in data)
	) {
		throw new Error(
			result.content.map((item) => (item.type === "text" ? item.text : "")).join("") || "Missing tool output",
		);
	}
	if ("truncated" in data && data.truncated) throw new Error(`Truncated output: ${tool}`);
	const empty = tool === "bgrep" && data.exit_code === 1 && !isError && !data.output;
	if (!empty && (isError || data.exit_code !== 0)) throw new Error(`${tool}: ${data.output.slice(0, 512)}`);
	return empty ? "" : data.output;
}

/** Clip text to at most `maxLines` lines and `maxBytes` UTF-8 bytes without splitting code points. */
export function sampleSection(title: string, data: string, maxLines: number, maxBytes: number): string {
	if (!data) return "";
	const buf = Buffer.from(data, "utf8");
	let end = 0;
	let count = 0;
	let i = 0;
	while (i < buf.length && i < maxBytes && count < maxLines) {
		if (buf[i] === 10) {
			end = i + 1;
			count++;
		}
		i++;
	}
	if (i === buf.length) {
		return `${title}\n${data}${end !== i ? "\n" : ""}`;
	}
	let preview: string;
	if (end > 0) {
		preview = buf.subarray(0, end).toString("utf8");
	} else {
		// Step back across UTF-8 continuation bytes so an overlong line never splits a character.
		let cut = Math.min(buf.length, maxBytes);
		while (cut > 0 && (buf[cut] & 0xc0) === 0x80) cut--;
		preview = `${buf.subarray(0, cut).toString("utf8")}...\n`;
	}
	const totalLines = countLines(data);
	return `${title}\n${preview}[sample clipped; ${totalLines} lines returned by tool]\n`;
}

function countLines(text: string): number {
	if (!text) return 0;
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) count++;
	}
	return text.charCodeAt(text.length - 1) === 10 ? count : count + 1;
}

function runBloodCli(
	executable: string,
	args: string[],
	cwd: string,
	stdin: string | undefined,
	timeout: number,
	signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string; code: number }> {
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const child = execFile(
			executable,
			args,
			{
				cwd,
				// Filters can inspect the environment. Do not pass Pi credentials to them.
				env: {},
				signal,
				timeout: timeout * 1000,
				maxBuffer: 4 * 1024 * 1024,
				encoding: "utf8",
			},
			(error, stdout, stderr) => {
				// A signal, missing executable or full buffer is not a CLI exit status.
				if (error && error.code === "ENOENT") {
					return reject(
						new Error(`Blood binary not found: ${executable} (check BLOODBORNE_BIN_DIR or ~/.local/bin)`),
					);
				}
				const code = error ? error.code : 0;
				if (typeof code !== "number") return reject(error);
				resolve({ stdout, stderr, code });
			},
		);
		child.stdin
			?.on("error", (error: NodeJS.ErrnoException) => {
				// A successful short-circuiting query (e.g. bgrep -q) can close its input early.
				if (error.code !== "EPIPE") reject(error);
			})
			.end(stdin);
	});
}
