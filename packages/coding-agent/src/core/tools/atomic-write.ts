import { randomBytes } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, open, readFile, readlink, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import { type BloodStage, stageBloodFile } from "../blood-native.ts";

// A dangling final link has no realpath yet. Follow the link rather than replacing it
// or writing directly to the destination before the native output has been verified.
async function resolveTarget(path: string): Promise<{ target: string; mode?: number }> {
	for (let depth = 0; depth <= 40; depth++) {
		let info: Stats;
		try {
			info = await lstat(path);
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
			return { target: path };
		}
		if (info.isFile()) return { target: path, mode: info.mode & 0o777 };
		if (!info.isSymbolicLink()) throw new Error(`Cannot atomically replace a non-regular file: ${path}`);
		const link = await readlink(path);
		if (link.endsWith(sep)) throw new Error(`Cannot write through a directory link: ${path}`);
		// Do not normalize '..' across an intermediate symlink.
		const next = isAbsolute(link) ? link : `${dirname(path)}${sep}${link}`;
		path = join(await realpath(dirname(next)), basename(next));
	}
	throw new Error("Too many symbolic links in write target");
}

/**
 * Atomically write UTF-8 text to a file via a sibling temp file and rename.
 * Preserves symlinks (writing through to the resolved target) and existing file modes.
 */
export async function writeFileAtomic(
	absolutePath: string,
	content: string,
	signal?: AbortSignal,
	options?: { stage?: BloodStage; original?: Buffer },
): Promise<void> {
	if (signal?.aborted) throw new Error("Operation aborted");
	const { target: targetPath, mode: existingMode } = await resolveTarget(absolutePath);
	if (signal?.aborted) throw new Error("Operation aborted");
	const tempPath = join(dirname(targetPath), `.bloodborne-tmp-${process.pid}-${randomBytes(6).toString("hex")}`);
	const flags = (options?.stage ? constants.O_RDWR : constants.O_WRONLY) | constants.O_CREAT | constants.O_EXCL;
	const handle = await open(tempPath, flags, existingMode ?? 0o666);
	try {
		try {
			if (options?.stage) await stageBloodFile(handle, options.stage, content, signal);
			else await handle.writeFile(content, "utf-8");
			if (existingMode !== undefined) await handle.chmod(existingMode);
		} finally {
			await handle.close();
		}
		// Native assembly may outlast a competing edit. Recheck the source after staging.
		if (options?.original) {
			const current = await resolveTarget(absolutePath);
			if (current.target !== targetPath || !(await readFile(targetPath)).equals(options.original)) {
				throw new Error(`${absolutePath} changed during editing. Read it again before retrying.`);
			}
		}
		if (signal?.aborted) throw new Error("Operation aborted");
		await rename(tempPath, targetPath);
	} catch (error) {
		try {
			await unlink(tempPath);
		} catch {}
		throw error;
	}
}
