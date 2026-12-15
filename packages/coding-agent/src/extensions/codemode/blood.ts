import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionToolContext } from "../../core/extensions/types.ts";
import { acceptsStdin, BLOOD_CLI_NAMES, type BloodCliName, callNestedBloodCli } from "./blood-cli.ts";

const BLOOD_CLI_NAME_SET: ReadonlySet<string> = new Set(BLOOD_CLI_NAMES);
const BLOOD_VM_TOOLS = [...BLOOD_CLI_NAMES, "read"] as const;
const bloodDescription = "Bounded Blood VM. Allow only tools used. Local: line_count(text).";

export function registerBlood(
	pi: ExtensionAPI,
	assets: { compiler?: string; defaultActive?: boolean; checkOverrides?: boolean } = {},
) {
	let compiler = process.env.BLOODBORNE_BLOODC ?? assets.compiler;
	if (compiler === undefined) {
		const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
		if (!isAbsolute(binDir)) throw new Error("BLOODBORNE_BIN_DIR must be an absolute path");
		compiler = join(binDir, "bloodc");
	}
	if (!isAbsolute(compiler)) throw new Error("BLOODBORNE_BLOODC must be an absolute path");
	pi.registerTool({
		name: "blood",
		label: "Blood",
		defaultActive: assets.defaultActive ?? true,
		description: bloodDescription,
		promptSnippet: "Run bounded Blood pipelines across bgrep, bfd, bdu, bjq, bawk, and read in one call",
		promptGuidelines: [
			"Use blood to combine searches, counts, file reads, and summaries in one call; codemode for JavaScript.",
		],
		prepareLoadout({ callable }) {
			const helpers = [bloodDescription];
			for (const { name, parameters } of callable) {
				switch (name) {
					case "bgrep":
						helpers.push(
							'bgrep: search(regex,path). Count matching lines with allow ["bgrep"] and source:',
							'fn main() needs { Tools, Output } { println(count_literal("text", "path")) }',
						);
						if (acceptsStdin(parameters)) helpers.push("matches(text,pattern)");
						break;
					case "bfd":
						helpers.push("bfd: files(pattern,path)");
						break;
					case "bdu":
						helpers.push("bdu: disk_summary(path) or disk(path) with rankings");
						break;
					case "bawk":
						helpers.push("bawk: fields_file(path,program)");
						if (acceptsStdin(parameters)) helpers.push("fields(text,program)");
						break;
					case "bjq":
						helpers.push("bjq: json_file(path,filter)");
						if (acceptsStdin(parameters)) helpers.push("json(text,filter)");
						break;
					case "read":
						helpers.push('read: read_file(path) or read_lines(path,"1","20") (1-based offset, line count)');
						break;
				}
			}
			// Omit duplicate CLI schemas from requests, not from nested dispatch or permission checks.
			return {
				descriptions: { blood: helpers.join("\n") },
				hiddenDeclarations: process.env.BLOODBORNE_COMPACT === "1" ? BLOOD_CLI_NAMES : undefined,
			};
		},
		parameters: Type.Object({
			source: Type.String({
				maxLength: 65536,
				description: "Begin with fn main() needs { Tools, Output } followed by a body in braces.",
			}),
			allow: Type.Array(Type.Enum(BLOOD_VM_TOOLS, { type: "string" }), {
				maxItems: BLOOD_VM_TOOLS.length,
				uniqueItems: true,
			}),
		}),
		reachesTools: (input) => BLOOD_VM_TOOLS.filter((n) => Array.isArray(input.allow) && input.allow.includes(n)),
		async execute(_id, { source, allow }, signal, _update, ctx) {
			const output = await executeBlood(compiler, source, allow, signal, ctx);
			return { content: [{ type: "text" as const, text: output }], details: { allow } };
		},
	});
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		const overridden = assets.checkOverrides ? findOverriddenBloodTools(pi) : [];
		if (overridden.length > 0) {
			ctx.ui.setStatus("blood", "Blood Tools (override)");
			const names = overridden.map((entry) => entry.name).join(", ");
			const sources = [...new Set(overridden.map((entry) => entry.source))].join(", ");
			ctx.ui.notify(
				`Profile extension overrides built-in Blood CLI tools (${names} from ${sources}). Exclude duplicate Blood extensions to use built-in wrappers.`,
				"warning",
			);
			return;
		}
		ctx.ui.setStatus("blood", "Blood Tools");
	});
	pi.registerCommand("blood-status", {
		description: "Show Blood tools, binaries, overrides, VM, skills and theme availability",
		async handler(_args, ctx) {
			const skills = pi.getCommands().filter((c) => c.source === "skill");
			const allTools = pi.getAllTools();
			const available = new Set(allTools.map((t) => t.name));
			const active = new Set(pi.getActiveTools());
			const bloodTools = BLOOD_CLI_NAMES.filter((n) => available.has(n));
			const overridden = assets.checkOverrides ? findOverriddenBloodTools(pi) : [];
			const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
			const missingBinaries = isAbsolute(binDir) ? await findMissingBinaries(binDir) : [...BLOOD_CLI_NAMES];
			const result = await pi.exec(compiler, ["--help"], { timeout: 3000 });
			const ready = result.code === 0 && result.stdout.includes("pi-vm");
			const vmState = ready ? (active.has("blood") ? "active" : "installed") : "missing";
			const parts = [
				`Blood tools: ${bloodTools.join(", ") || "none"}`,
				missingBinaries.length > 0 ? `Missing binaries: ${missingBinaries.join(", ")}` : `Binaries: ok (${binDir})`,
				`Blood VM: ${vmState}`,
			];
			if (overridden.length > 0) {
				const sources = [...new Set(overridden.map((entry) => entry.source))].join(", ");
				parts.push(`Overridden: ${overridden.map((entry) => entry.name).join(", ")} (${sources})`);
			}
			parts.push(`${skills.length} skills`, `${ctx.ui.getAllThemes().length} themes: ${ctx.ui.theme.name}`);
			const healthy =
				bloodTools.length === BLOOD_CLI_NAMES.length &&
				missingBinaries.length === 0 &&
				ready &&
				overridden.length === 0;
			ctx.ui.notify(parts.join(" · "), healthy ? "info" : "warning");
		},
	});
}

function findOverriddenBloodTools(pi: ExtensionAPI): Array<{ name: string; source: string }> {
	const overridden: Array<{ name: string; source: string }> = [];
	for (const tool of pi.getAllTools()) {
		if (!BLOOD_CLI_NAME_SET.has(tool.name)) continue;
		if (tool.sourceInfo.source !== "builtin") {
			overridden.push({ name: tool.name, source: tool.sourceInfo.path || tool.sourceInfo.source });
		}
	}
	return overridden;
}

async function findMissingBinaries(binDir: string): Promise<BloodCliName[]> {
	const checks = await Promise.all(
		BLOOD_CLI_NAMES.map(async (name) => {
			try {
				await access(join(binDir, name), constants.X_OK);
				return undefined;
			} catch {
				return name;
			}
		}),
	);
	return checks.filter((name): name is BloodCliName => name !== undefined);
}

function parsePositiveInt(raw: string, label: string): number {
	if (!/^[1-9]\d*$/.test(raw)) throw new Error(`Invalid Blood read ${label}: ${raw}`);
	const value = Number(raw);
	if (!Number.isSafeInteger(value)) throw new Error(`Invalid Blood read ${label}: ${raw}`);
	return value;
}

async function callNestedRead(
	ctx: ExtensionToolContext,
	args: readonly string[],
	signal: AbortSignal | undefined,
): Promise<string> {
	signal?.throwIfAborted();
	if (args.length < 1 || args.length > 3 || !args[0]) {
		throw new Error("Invalid Blood read request");
	}
	const wrapper = ctx.tools.find((candidate) => candidate.name === "read");
	if (!wrapper) throw new Error("Blood tool not callable: read");
	const input: { path: string; offset?: number; limit?: number } = { path: args[0] };
	if (args.length >= 2) input.offset = parsePositiveInt(args[1], "offset");
	if (args.length === 3) input.limit = parsePositiveInt(args[2], "limit");
	const { result, isError } = await ctx.executeTool("read", input, { signal });
	signal?.throwIfAborted();
	if (isError) {
		const message = result.content.map((item) => (item.type === "text" ? item.text : "")).join("");
		throw new Error(message || "Failed Blood tool: read");
	}
	// Nested tool details are supplied by the registered read implementation, including extensions.
	const details: unknown = result.details;
	if (details && typeof details === "object" && "truncation" in details && details.truncation) {
		throw new Error("Truncated Blood read: request a smaller range with read_lines");
	}
	if (result.structuredContent !== undefined) {
		if (typeof result.structuredContent !== "string") {
			throw new Error("read returned non-text content");
		}
		return result.structuredContent;
	}
	if (result.content.some((item) => item.type !== "text")) {
		throw new Error("read returned non-text content");
	}
	return result.content.map((item) => (item.type === "text" ? item.text : "")).join("");
}

async function executeBlood(
	compiler: string,
	source: string,
	allow: readonly string[],
	parent: AbortSignal | undefined,
	ctx: ExtensionToolContext,
) {
	const deadline = AbortSignal.timeout(60000);
	const signal = parent ? AbortSignal.any([parent, deadline]) : deadline;
	if (Buffer.byteLength(source) > 65536) throw new Error("Blood source exceeds 64 KiB");
	signal.throwIfAborted();
	const child = spawn(compiler, ["pi-vm", "-"], { stdio: "pipe", env: {} });
	const lines = createInterface({ input: child.stdout });
	let error = "";
	child.stderr.setEncoding("utf8").on("data", (s: string) => {
		error = (error + s).slice(0, 4096);
	});
	const closed = new Promise<number | null>((resolve) => {
		child.once("error", (e) => {
			error = e.message;
			resolve(null);
		});
		child.once("close", resolve);
	});
	const stop = () => {
		child.kill();
	};
	child.stdin.on("error", stop);
	signal.addEventListener("abort", stop, { once: true });
	try {
		child.stdin.write(`${JSON.stringify([source, allow])}\n`);
		let output: string | undefined;
		let count = 0;
		for await (const line of lines) {
			signal.throwIfAborted();
			const frame: unknown = JSON.parse(line);
			if (!frame || typeof frame !== "object" || output !== undefined) throw new Error("Invalid Blood frame");
			if ("output" in frame && typeof frame.output === "string") {
				output = frame.output;
				continue;
			}
			if (
				!("tool" in frame) ||
				typeof frame.tool !== "string" ||
				!("args" in frame) ||
				!Array.isArray(frame.args) ||
				!frame.args.every((s: unknown) => typeof s === "string") ||
				!("piped" in frame) ||
				typeof frame.piped !== "boolean"
			)
				throw new Error("Invalid Blood request");
			const tool = BLOOD_VM_TOOLS.find((n) => n === frame.tool);
			if (!tool || !allow.includes(tool)) throw new Error(`Blood capability denied: ${frame.tool}`);
			if (++count > 32) throw new Error("Blood call limit exceeded");
			const args: string[] = frame.args;
			if (frame.piped && args.length === 0) throw new Error("Invalid Blood request");
			let reply: string;
			if (tool === "read") {
				if (frame.piped) throw new Error("read does not accept stdin");
				reply = await callNestedRead(ctx, args, signal);
			} else {
				const stdin = frame.piped ? args.shift() : undefined;
				reply = await callNestedBloodCli(ctx, tool, args, signal, stdin);
			}
			child.stdin.write(`${JSON.stringify(reply)}\n`);
		}
		const code = await closed;
		signal.throwIfAborted();
		if (code !== 0 || output === undefined) throw new Error(error.trim() || "Blood VM exited without output");
		return output;
	} finally {
		signal.removeEventListener("abort", stop);
		lines.close();
		stop();
		await closed;
	}
}
