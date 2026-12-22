import { isUtf8 } from "node:buffer";
import { execFile, spawn } from "node:child_process";
import type { FileHandle } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { buffer } from "node:stream/consumers";
import type { TextReplacement } from "./tools/edit-diff.ts";

export type BloodReader = (frame: ArrayBuffer) => string | null | Promise<string>;
let bloodReader: BloodReader | undefined;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Only the checkout preload installs this binding. Never require a module from an environment variable. */
export function installBloodReader(reader: BloodReader): void {
	if (bloodReader) throw new Error("Blood reader already installed");
	bloodReader = reader;
}

/** The standalone reader remains usable by hosts that do not load native add-ons. */
export function getBloodReader(signal?: AbortSignal): BloodReader | undefined {
	if (bloodReader) return bloodReader;
	const binary = process.env.BLOODBORNE_BREAD;
	if (!binary) return undefined;
	return (frame) => (isUtf8(frame) ? runBloodBinary(binary, [], new Uint8Array(frame), signal) : null);
}

/** Run a trusted executable, never a binary produced from the supplied input. */
export function runBloodBinary(
	binary: string,
	args: string[],
	input: string | Uint8Array,
	signal?: AbortSignal,
	grep = false,
): Promise<string> {
	signal?.throwIfAborted();
	if (!isAbsolute(binary)) throw new Error("Blood requires an absolute executable path");
	return new Promise((accept, reject) => {
		const child = execFile(
			binary,
			args,
			{ env: {}, signal, timeout: 5000, maxBuffer: 65536, encoding: "buffer" },
			(error, stdout, stderr) => {
				if (error) {
					if (grep && error.code === 1 && !stdout.length && !stderr.length) return accept("");
					return reject(
						new Error(`Blood ${basename(binary)} failed: ${error.code ?? error.signal ?? error.name}`),
					);
				}
				try {
					accept(utf8Decoder.decode(stdout));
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

/** A trusted file producer. The child receives a frame and a descriptor, never a destination path. */
export interface BloodStage {
	binary: string;
	input: string;
}

const maxBytes = 65536;

export function planBloodWrite(content: string): BloodStage | undefined {
	const binary = process.env.BLOODBORNE_BWRITE;
	if (!binary) return undefined;
	if (!content.isWellFormed()) throw new Error("Cannot write malformed Unicode");
	const size = Buffer.byteLength(content);
	if (size > maxBytes) return undefined;
	return { binary, input: `${size}\n${content}` };
}

export function planBloodEdit(
	original: string,
	bom: string,
	replacements: TextReplacement[],
	expected: string,
): BloodStage | undefined {
	const binary = process.env.BLOODBORNE_SPLICE;
	if (!binary) return undefined;
	if (!expected.isWellFormed()) throw new Error("Cannot edit malformed Unicode");
	if (replacements.length > 32 || Buffer.byteLength(original) > maxBytes || Buffer.byteLength(expected) > maxBytes) {
		return undefined;
	}
	// The preview excludes the BOM; the native writer produces the complete file.
	return { binary, input: spliceFrame(original, replacements, bom.length) };
}

/** Wait for the child to release the staging file even on abort, then verify every byte before publication. */
export async function stageBloodFile(
	file: FileHandle,
	{ binary, input }: BloodStage,
	expected: string,
	signal?: AbortSignal,
): Promise<void> {
	signal?.throwIfAborted();
	if (!isAbsolute(binary)) throw new Error("Blood requires an absolute executable path");
	await new Promise<void>((resolve, reject) => {
		const child = spawn(binary, [], {
			env: {},
			stdio: ["pipe", file.fd, "ignore"],
			signal,
			timeout: 5000,
			killSignal: "SIGKILL",
		});
		let failure: Error | undefined;
		let inputFailure: Error | undefined;
		child.on("error", (error) => {
			failure = error;
		});
		child.once("close", (code, reason) => {
			if (failure) reject(failure);
			else if (code !== 0) reject(new Error(`Blood ${basename(binary)} failed: ${reason ?? code}`));
			else if (inputFailure) reject(inputFailure);
			else resolve();
		});
		child.stdin
			?.on("error", (error) => {
				// Prefer the producer's exit status to EPIPE, but don't publish after a failed send.
				inputFailure = error;
			})
			.end(input);
	});
	signal?.throwIfAborted();
	const bytes = Buffer.from(expected);
	// Read one extra byte to detect trailing output without buffering an unbounded file.
	const staged = await buffer(file.createReadStream({ start: 0, end: bytes.length, autoClose: false }));
	if (!staged.equals(bytes)) throw new Error(`Blood ${basename(binary)} output differs from preview`);
}

export function spliceBlood(
	directory: string,
	original: string,
	replacements: TextReplacement[],
	signal?: AbortSignal,
) {
	return runBloodBinary(join(directory, "splice"), [], spliceFrame(original, replacements, 0), signal);
}

function spliceFrame(original: string, replacements: TextReplacement[], prefix: number): string {
	const length = Buffer.byteLength(original);
	if (length > maxBytes || replacements.length > 32) throw new Error("Dream edit limit exceeded");
	const parts = [`${length}\n`, original];
	let bytes = 0;
	for (const { matchIndex, matchLength, newText } of replacements) {
		const size = Buffer.byteLength(newText);
		bytes += size;
		if (bytes > maxBytes || !newText.isWellFormed()) throw new Error("Invalid Dream replacement");
		parts.push(`${matchIndex + prefix}\n${matchLength}\n${size}\n`, newText);
	}
	return parts.join("");
}
