import { execFile } from "node:child_process";
import { basename, isAbsolute, join } from "node:path";
import type { TextReplacement } from "./tools/edit-diff.ts";

/** Run a trusted executable, never a binary produced from the supplied input. */
export function runBloodBinary(
	binary: string,
	args: string[],
	input: string,
	signal?: AbortSignal,
	grep = false,
): Promise<string> {
	signal?.throwIfAborted();
	if (!isAbsolute(binary)) throw new Error("Dream requires an absolute executable path");
	return new Promise((accept, reject) => {
		const child = execFile(
			binary,
			args,
			{ env: {}, signal, timeout: 5000, maxBuffer: 65536, encoding: "buffer" },
			(error, stdout, stderr) => {
				if (error) {
					if (grep && error.code === 1 && !stdout.length && !stderr.length) return accept("");
					return reject(new Error(`Dream ${basename(binary)} failed: ${error.code ?? error.name}`));
				}
				try {
					accept(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout));
				} catch (cause) {
					reject(cause);
				}
			},
		);
		child.stdin
			?.on("error", (error: NodeJS.ErrnoException) => {
				// Let the execFile callback report exit status when a tool closes stdin early.
				if (error.code !== "EPIPE") reject(error);
			})
			.end(input);
	});
}

export function spliceBlood(
	directory: string,
	original: string,
	replacements: TextReplacement[],
	signal?: AbortSignal,
) {
	if (Buffer.byteLength(original) > 65536 || replacements.length > 32) throw new Error("Dream edit limit exceeded");
	const parts = [`${Buffer.byteLength(original)}\n`, original];
	let bytes = 0;
	for (const { matchIndex, matchLength, newText } of replacements) {
		const size = Buffer.byteLength(newText);
		bytes += size;
		if (bytes > 65536 || !newText.isWellFormed()) throw new Error("Invalid Dream replacement");
		parts.push(`${matchIndex}\n${matchLength}\n${size}\n`, newText);
	}
	return runBloodBinary(join(directory, "splice"), [], parts.join(""), signal);
}
