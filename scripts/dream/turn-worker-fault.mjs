// Scripted peer for the offline transport's negative controls.
import { packet } from "./turn-worker.mjs";

const fault = process.argv[2];
process.stdout.write("T1 ready\n");
let sequence = 0;
let bytes = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
	bytes = Buffer.concat([bytes, chunk]);
	if (bytes.length < 5 || bytes.length < 5 + bytes[4]) return;
	bytes = Buffer.alloc(0);
	sequence++;
	const reply = packet(1, "dispatch\n");
	switch (fault) {
		case "exit": process.exit(17); break;
		case "post-dispatch":
			if (sequence > 1) process.exit(18);
			process.stdout.write(reply);
			break;
		case "stall": break;
		case "short": process.stdout.end(reply.subarray(0, 6)); process.stdin.destroy(); break;
		case "stale": process.stdout.write(packet(0, "dispatch\n")); break;
		case "extra": process.stdout.write(Buffer.concat([reply, reply])); break;
		case "oversize": process.stdout.write(Buffer.alloc(42)); break;
		case "wrong": process.stdout.write(packet(1, "truncate\n")); break;
		case "receipt": process.stdout.write(reply); break;
		default: throw new Error("Unknown test case");
	}
});
process.stdin.on("end", () => process.stdout.end("T1 done 0\n"));
