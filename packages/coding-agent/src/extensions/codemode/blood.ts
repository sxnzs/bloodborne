import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionToolContext } from "../../core/extensions/types.ts";

const names = ["bgrep", "bfd", "bdu", "bjq", "bawk"] as const;
const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
const compiler = process.env.BLOODBORNE_BLOODC ?? join(binDir, "bloodc");

export function registerBlood(pi: ExtensionAPI) {
	if (!isAbsolute(binDir)) throw new Error("BLOODBORNE_BIN_DIR must be an absolute path");
	if (!isAbsolute(compiler)) throw new Error("BLOODBORNE_BLOODC must be an absolute path");
	pi.registerTool({
		name: "blood",
		label: "Blood",
		description:
			'Execute a bounded Blood program in the native VM. Supply source and the exact tools it may call. Example: fn main() needs { Tools, Output } { print(fields(search("TODO", "."), "END {print NR}")) } with allow [bgrep, bawk].',
		promptGuidelines: [
			"Prefer blood for search and text pipelines. Helpers: files(pattern,path) uses bfd, search(pattern,path) and matches(text,pattern) use bgrep, disk(path) uses bdu, json(text,filter) uses bjq, fields(text,program) uses bawk. Use codemode for JavaScript.",
		],
		parameters: Type.Object({
			source: Type.String({ maxLength: 65536 }),
			allow: Type.Array(Type.Union(names.map((n) => Type.Literal(n))), { maxItems: 5, uniqueItems: true }),
		}),
		reachesTools: (input) => names.filter((n) => Array.isArray(input.allow) && input.allow.includes(n)),
		async execute(_id, { source, allow }, signal, _update, ctx) {
			const deadline = AbortSignal.timeout(60000);
			const run = signal ? AbortSignal.any([signal, deadline]) : deadline;
			const output = await executeBlood(source, allow, run, ctx);
			return { content: [{ type: "text" as const, text: output }], details: { allow } };
		},
	});
	pi.on("session_start", (_event, ctx) => {
		if (ctx.hasUI) ctx.ui.setStatus("blood", "Blood VM");
	});
	pi.registerCommand("blood-status", {
		description: "Show Blood runtime, skills and theme availability",
		async handler(_args, ctx) {
			const skills = pi.getCommands().filter((c) => c.source === "skill");
			const available = new Set(pi.getAllTools().map((t) => t.name));
			const result = await pi.exec(compiler, ["--help"], { timeout: 3000 });
			const ready = result.code === 0 && result.stdout.includes("pi-vm");
			ctx.ui.notify(
				[
					`Blood VM: ${ready ? "installed" : "missing"}`,
					names.filter((n) => available.has(n)).join(", "),
					`${skills.length} skills`,
					`${ctx.ui.getAllThemes().length} themes: ${ctx.ui.theme.name}`,
				].join(" · "),
				ready ? "info" : "warning",
			);
		},
	});
}

async function executeBlood(source: string, allow: readonly string[], signal: AbortSignal, ctx: ExtensionToolContext) {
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
			const { result, isError } = await ctx.executeTool(tool, { args, stdin, timeout: 30 }, { signal });
			const data = result.structuredContent;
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
