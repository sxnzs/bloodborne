// Compile one trusted snapshot, then publish only the checked native replies, never executable code.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compiler, digest, invoke } from "./dream/runtime.mjs";
import { boundedFrames } from "./dream/turn-frames.mjs";
import { checkedTable, tableHeader, turnSource, turnTable } from "./dream/turn-table.mjs";

const policy = readFileSync(turnSource);
const compilerHash = digest(readFileSync(compiler));
mkdirSync(dirname(turnTable), { recursive: true });
const stage = mkdtempSync(join(dirname(turnTable), ".turn-"));
try {
	const binary = join(stage, "turn");
	invoke(compiler, ["build", "-", "-o", binary], policy, { timeout: 30000 });
	let text = `${tableHeader(policy)}\n`;
	for (const [frame, expected] of boundedFrames()) {
		const reply = invoke(binary, [], frame, { env: {} });
		if (reply !== `${expected}\n`) throw new Error(`Wrong native Blood verdict for ${frame}`);
		text += `${frame} ${reply}`;
	}
	const file = join(stage, "turn.table");
	writeFileSync(file, text, { flag: "wx" });
	checkedTable(readFileSync(file, "utf8"), readFileSync(turnSource));
	renameSync(file, turnTable);
	console.log(`Built ${turnTable} (sha256 ${digest(text)}) with bloodc ${compilerHash}`);
} finally {
	rmSync(stage, { recursive: true, force: true });
}
