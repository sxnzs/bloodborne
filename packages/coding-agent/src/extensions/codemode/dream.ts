// The host owns file handles and process permissions. Blood owns the query and every scheduling decision.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { Type } from "typebox";
import { runBloodBinary as native } from "../../core/blood-native.ts";
import type { ExtensionAPI } from "../../core/extensions/types.ts";

const limit = 65536;
const names = ["bgrep", "bawk"] as const;

interface Request {
	tool: string;
	path: string;
	op: string;
	input: string;
	output?: string;
}

export function registerDream(pi: ExtensionAPI, directory: string, file: string) {
	const bin = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
	const name = basename(file);
	if (
		!isAbsolute(directory) ||
		!isAbsolute(bin) ||
		!isAbsolute(file) ||
		resolve(file) !== file ||
		!name ||
		name === "-" ||
		/["\\:]/.test(name) ||
		[...name].some((c) => c.charCodeAt(0) < 32) ||
		Buffer.byteLength(name) > 4096 ||
		!constants.O_NOFOLLOW
	) {
		throw new Error("Dream requires absolute trusted directories and one absolute regular file");
	}
	const pending = new Map<string, Request>();
	for (const tool of names) {
		pi.registerTool({
			name: `dream_${tool}`,
			label: tool,
			exposure: "deferred",
			description: "Run one scoped, read-only Dream request.",
			parameters: Type.Object({ ticket: Type.String(), path: Type.String(), op: Type.String() }),
			async execute(_id, { ticket, path, op }, signal, _update, ctx) {
				const request = pending.get(ticket);
				if (
					!request ||
					request.tool !== tool ||
					request.path !== path ||
					request.op !== op ||
					dirname(path) !== resolve(ctx.cwd)
				) {
					throw new Error("Invalid Dream request");
				}
				pending.delete(ticket);
				signal?.throwIfAborted();
				const search = op.startsWith("S");
				const input = search ? await snapshot(path, signal) : request.input;
				const args =
					tool === "bawk"
						? ["-safe", "END {print NR}"]
						: search
							? ["--no-config", "-n", "--", op.slice(1)]
							: ["--no-config", "--", op.slice(1)];
				if (
					!search &&
					args.reduce((size, arg) => size + Buffer.byteLength(arg), Buffer.byteLength(input)) > limit
				) {
					throw new Error("Dream argument limit exceeded");
				}
				request.output = await native(join(bin, tool), args, input, signal, tool === "bgrep");
				const bytes = Buffer.byteLength(request.output);
				return { content: [{ type: "text", text: `${bytes} bytes` }], details: { bytes } };
			},
		});
	}
	pi.registerTool({
		name: "hunt",
		label: "Hunt Mode",
		exposure: "model-only",
		description: `Read-only Blood pipeline for ${JSON.stringify(name)}. Use search, matches, line counting and print. Example: fn main() needs { Tools, Output } { let hits = search("TODO", ${JSON.stringify(name)}); print(fields(hits, "END {print NR}")) }. Allow bgrep and bawk for counts.`,
		parameters: Type.Object({
			source: Type.String({ maxLength: limit }),
			allow: Type.Array(Type.Union([Type.Literal("bgrep"), Type.Literal("bawk")]), {
				maxItems: 2,
				uniqueItems: true,
			}),
		}),
		reachesTools: (input) =>
			names.filter((n) => Array.isArray(input.allow) && input.allow.includes(n)).map((n) => `dream_${n}`),
		async execute(_id, { source, allow }, signal, _update, ctx) {
			const deadline = AbortSignal.timeout(60000);
			const run = signal ? AbortSignal.any([signal, deadline]) : deadline;
			if (resolve(ctx.cwd) !== dirname(file)) throw new Error("Dream file outside session directory");
			if (!allow.includes("bgrep")) throw new Error("Dream requires bgrep");
			if (Buffer.byteLength(source) > limit || !source.isWellFormed()) throw new Error("Invalid Dream source");
			const plan = await native(join(directory, "lower"), [], source, run);
			if (!plan.startsWith(`D1\n${name}\n`)) throw new Error("Dream file not granted");
			const grants = allow.includes("bawk") ? "gc" : "g";
			let trace = "";
			let value = "";
			while (true) {
				const frame = await native(
					join(directory, "schedule"),
					[],
					`${name}\n${grants}\n32\n${trace}\n${plan}`,
					run,
				);
				const [op, literal, ...rest] = frame.split("\n");
				if (!op || !frame.endsWith("\n")) throw new Error("Invalid Dream frame");
				if (op === "N" || op === "P") {
					if (!trace || (rest.length ? rest.length !== 1 || !literal?.startsWith("L") : literal !== "")) {
						throw new Error("Invalid Dream output");
					}
					const text = (literal ? literal.slice(1) : value) + (op === "N" ? "\n" : "");
					if (Buffer.byteLength(text) > limit) throw new Error("Dream output limit exceeded");
					return { content: [{ type: "text", text }], details: { calls: trace.length, allow } };
				}
				const tool = op === "C" ? "bawk" : "bgrep";
				if (
					rest.length ||
					literal !== "" ||
					trace.length >= 32 ||
					!allow.includes(tool) ||
					(trace ? op !== "C" && !op.startsWith("F") : !op.startsWith("S"))
				) {
					throw new Error("Invalid Dream dispatch");
				}
				const ticket = randomUUID();
				const request: Request = { tool, path: file, op, input: value };
				pending.set(ticket, request);
				try {
					const { result, isError } = await ctx.executeTool(
						`dream_${tool}`,
						{ ticket, path: file, op },
						{ signal: run },
					);
					run.throwIfAborted();
					if (isError || request.output === undefined) {
						throw new Error(
							result.content.map((item) => (item.type === "text" ? item.text : "")).join("") ||
								"Dream dispatch failed",
						);
					}
					value = request.output;
					trace += value ? "1" : "0";
				} finally {
					pending.delete(ticket);
				}
			}
		},
	});
}

async function snapshot(path: string, signal?: AbortSignal): Promise<string> {
	const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const info = await handle.stat();
		if (!info.isFile() || info.nlink !== 1 || info.size > limit) {
			throw new Error("Dream requires a regular file with one link up to 64 KiB");
		}
		const bytes = Buffer.alloc(info.size + 1);
		let offset = 0;
		while (offset < bytes.length) {
			signal?.throwIfAborted();
			const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
			if (!bytesRead) break;
			offset += bytesRead;
		}
		const after = await handle.stat();
		if (offset !== info.size || after.ctimeMs !== info.ctimeMs) throw new Error("Dream file changed during read");
		const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, offset));
		if (text.includes("\0")) throw new Error("Dream requires text input");
		return text;
	} finally {
		await handle.close();
	}
}
