// One outstanding request. The transport owns sequence numbers, not the policy.
import { spawn } from "node:child_process";
import { dirname } from "node:path";

const valid = /^T1(?:R[stlaepd][01]|B[01]{1,32}|F(?:e[01]--|[cn](?:[01][01-]-|00[01])))$/;

export function packet(id, frame) {
	const bytes = Buffer.allocUnsafe(5 + frame.length);
	bytes.writeUInt32BE(id);
	bytes[4] = frame.length;
	bytes.write(frame, 5, "latin1");
	return bytes;
}

export async function withWorker(program, args, run, deadlineMs = 5000) {
	const child = spawn(program, args, { env: {}, cwd: dirname(program) });
	let failure;
	let pending;
	let stderr = "";
	let count = 0;
	let closing = false;
	const closed = new Promise((resolve) => child.once("close", (code, signal) => {
		if (code !== 0 || !closing || pending) fail(new Error(`Worker exited: ${signal ?? code} ${stderr}`));
		resolve();
	}));
	function fail(error) {
		failure ??= error;
		if (pending) {
			clearTimeout(pending.timer);
			pending.reject(failure);
			pending = undefined;
		}
		if (child.pid && child.exitCode === null && child.signalCode === null && !child.killed) child.kill("SIGKILL");
	}
	for (const stream of [child, child.stdin, child.stdout, child.stderr]) stream.on("error", fail);
	child.stderr.on("data", (chunk) => {
		if (stderr.length + chunk.length > 4096) return fail(new Error("Worker stderr overflow"));
		stderr += chunk;
	});
	child.stdout.on("data", (chunk) => {
		if (!pending) return fail(new Error("Unexpected worker output"));
		if ((pending.data?.length ?? 0) + chunk.length > 41) return fail(new Error("Worker reply overflow"));
		const data = pending.data ? Buffer.concat([pending.data, chunk]) : chunk;
		pending.data = data;
		const { text } = pending;
		if (!text && data.length < 5) return;
		if (!text && (data.readUInt32BE() !== count || data[4] < 1 || data[4] > 36)) {
			return fail(new Error("Invalid worker reply header"));
		}
		const size = text ? text.length : 5 + data[4];
		if (data.length < size) return;
		if (data.length !== size || (text && data.toString("latin1") !== text)) {
			return fail(new Error("Invalid worker framing"));
		}
		clearTimeout(pending.timer);
		pending.resolve(data.toString("latin1", text ? 0 : 5));
		pending = undefined;
	});
	function receive(text) {
		if (failure) throw failure;
		if (pending) throw new Error("Overlapping worker requests");
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => fail(new Error("Worker timed out")), deadlineMs);
			pending = { text, resolve, reject, timer };
		});
	}
	function request(frame) {
		if (closing || !valid.test(frame)) throw new Error("Invalid worker request");
		const reply = receive();
		child.stdin.write(packet(++count, frame));
		return reply;
	}
	try {
		await receive("T1 ready\n");
		const result = await run(request, child.pid);
		const receipt = receive(`T1 done ${count}\n`);
		closing = true;
		child.stdin.end();
		await receipt;
		const timer = setTimeout(() => fail(new Error("Worker failed to exit")), deadlineMs);
		await closed;
		clearTimeout(timer);
		if (failure) throw failure;
		return { result, count, stderr };
	} finally {
		if (!closing) fail(new Error("Worker run aborted"));
		await closed;
	}
}
