import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, writeFile as fsWriteFile, lstat, open, realpath, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

function isEnoent(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * Atomically write UTF-8 text to a file via a sibling temp file and rename.
 * Preserves symlinks (writing through to the resolved target) and existing file modes.
 */
export async function writeFileAtomic(absolutePath: string, content: string, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) throw new Error("Operation aborted");

	let targetPath = absolutePath;
	let existingMode: number | undefined;
	try {
		const linkInfo = await lstat(absolutePath);
		if (linkInfo.isSymbolicLink()) {
			try {
				targetPath = await realpath(absolutePath);
				const targetInfo = await stat(targetPath);
				existingMode = targetInfo.mode & 0o777;
			} catch (error) {
				if (isEnoent(error)) {
					// Dangling symlink: write through so POSIX creates the symlink target.
					await fsWriteFile(absolutePath, content, "utf-8");
					return;
				}
				throw error;
			}
		} else {
			existingMode = linkInfo.mode & 0o777;
		}
	} catch (error) {
		if (!isEnoent(error)) throw error;
	}

	if (signal?.aborted) throw new Error("Operation aborted");
	const tempPath = join(dirname(targetPath), `.bloodborne-tmp-${process.pid}-${randomBytes(6).toString("hex")}`);
	const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL;
	let handle: Awaited<ReturnType<typeof open>> | undefined;
	try {
		handle = await open(tempPath, flags, existingMode ?? 0o666);
		await handle.writeFile(content, "utf-8");
		await handle.close();
		handle = undefined;
		if (existingMode !== undefined) {
			await chmod(tempPath, existingMode);
		}
		if (signal?.aborted) throw new Error("Operation aborted");
		await rename(tempPath, targetPath);
	} catch (error) {
		if (handle) {
			try {
				await handle.close();
			} catch {}
		}
		try {
			await unlink(tempPath);
		} catch {}
		throw error;
	}
}
