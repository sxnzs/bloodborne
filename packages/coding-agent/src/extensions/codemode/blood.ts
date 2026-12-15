import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionToolContext } from "../../core/extensions/types.ts";
import { BLOOD_CLI_NAMES } from "./blood-cli.ts";

const names = BLOOD_CLI_NAMES;
const bloodDescription = "Bounded Blood. Allow only tools used. Local: line_count(text).";
const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");

export function registerBlood(pi: ExtensionAPI, assets: { compiler?: string; defaultActive?: boolean } = {}) {
	const compiler = process.env.BLOODBORNE_BLOODC ?? assets.compiler ?? join(binDir, "bloodc");
	if (!isAbsolute(binDir)) throw new Error("BLOODBORNE_BIN_DIR must be an absolute path");
	if (!isAbsolute(compiler)) throw new Error("BLOODBORNE_BLOODC must be an absolute path");
	pi.registerTool({
		name: "blood",
		label: "Blood",
		defaultActive: assets.defaultActive ?? true,
		description: bloodDescription,
		promptGuidelines: [
			"Use blood to combine searches, counts and file summaries in one call; codemode for JavaScript.",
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
				}
			}
			// Omit duplicate schemas from requests, not from nested dispatch or permission checks.
			return {
				descriptions: { blood: helpers.join("\n") },
				hiddenDeclarations: process.env.BLOODBORNE_COMPACT === "1" ? names : undefined,
			};
		},
		parameters: Type.Object({
			source: Type.String({
				maxLength: 65536,
				description: "Begin with fn main() needs { Tools, Output } followed by a body in braces.",
			}),
			allow: Type.Array(Type.Enum(names, { type: "string" }), { maxItems: names.length, uniqueItems: true }),
		}),
		reachesTools: (input) => names.filter((n) => Array.isArray(input.allow) && input.allow.includes(n)),
		async execute(_id, { source, allow }, signal, _update, ctx) {
			const output = await executeBlood(compiler, source, allow, signal, ctx);
			return { content: [{ type: "text" as const, text: output }], details: { allow } };
		},
	});
	pi.on("session_start", (_event, ctx) => {
		if (ctx.hasUI) ctx.ui.setStatus("blood", "Blood Tools");
	});
	pi.registerCommand("blood-status", {
		description: "Show Blood tools, VM, skills and theme availability",
		async handler(_args, ctx) {
			const skills = pi.getCommands().filter((c) => c.source === "skill");
			const available = new Set(pi.getAllTools().map((t) => t.name));
			const result = await pi.exec(compiler, ["--help"], { timeout: 3000 });
			const ready = result.code === 0 && result.stdout.includes("pi-vm");
			ctx.ui.notify(
				[
					`Blood tools: ${names.filter((n) => available.has(n)).join(", ") || "none"}`,
					`Blood VM: ${ready ? "installed" : "missing"}`,
					`${skills.length} skills`,
					`${ctx.ui.getAllThemes().length} themes: ${ctx.ui.theme.name}`,
				].join(" · "),
				available.size > 0 ? "info" : "warning",
			);
		},
	});
}

// Profile extensions supply JSON schemas. An argv-only wrapper can silently discard stdin.
function acceptsStdin(params: object): boolean {
	return (
		"properties" in params &&
		params.properties !== null &&
		typeof params.properties === "object" &&
		"stdin" in params.properties
	);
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
			const tool = frame.tool;
			if (!names.some((n) => n === tool) || !allow.includes(tool))
				throw new Error(`Blood capability denied: ${tool}`);
			if (++count > 32) throw new Error("Blood call limit exceeded");
			const args: string[] = frame.args;
			const stdin = frame.piped ? args.shift() : undefined;
			const wrapper = ctx.tools.find((candidate) => candidate.name === tool);
			if (!wrapper) throw new Error(`Blood tool not callable: ${tool}`);
			if (frame.piped && !acceptsStdin(wrapper.parameters)) {
				throw new Error(`${tool} does not accept stdin. Use the Bloodborne pipeline wrappers.`);
			}
			const input = frame.piped
				? { args, stdin, timeout: 30 }
				: wrapper.outputSchema
					? { args, timeout: 30 }
					: { args };
			const { result, isError } = await ctx.executeTool(tool, input, { signal });
			signal.throwIfAborted();
			const data = result.structuredContent;
			if (!wrapper.outputSchema && data === undefined) {
				const text = result.content.map((x) => (x.type === "text" ? x.text : "")).join("");
				if (isError) throw new Error(text || `Failed Blood tool: ${tool}`);
				const details: unknown = result.details;
				if (details && typeof details === "object" && "truncated" in details && details.truncated) {
					throw new Error(`Truncated output: ${tool}`);
				}
				const empty = text === "(no output)" || (tool === "bgrep" && text === "No matches");
				child.stdin.write(`${JSON.stringify(empty ? "" : text)}\n`);
				continue;
			}
			if (
				!data ||
				typeof data !== "object" ||
				!("output" in data) ||
				typeof data.output !== "string" ||
				!("exit_code" in data)
			)
				throw new Error(
					result.content.map((x) => (x.type === "text" ? x.text : "")).join("") || "Missing tool output",
				);
			if ("truncated" in data && data.truncated) throw new Error(`Truncated output: ${tool}`);
			const empty = tool === "bgrep" && data.exit_code === 1;
			if (!empty && (isError || data.exit_code !== 0)) throw new Error(`${tool}: ${data.output.slice(0, 512)}`);
			child.stdin.write(`${JSON.stringify(empty ? "" : data.output)}\n`);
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
