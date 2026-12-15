// Compile trusted snapshots and publish only checked native replies, never executable code.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { compiler, digest, invoke } from "./dream/runtime.mjs";
import { agentSpec, checkedTable, tableHeader, turnSpec } from "./dream/turn-table.mjs";

const compilerHash = digest(readFileSync(compiler));
const out = dirname(turnSpec.table);
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(out, ".turn-"));
try {
	const specs = [turnSpec, agentSpec];
	for (const spec of specs) {
		const policy = readFileSync(spec.source);
		const binary = join(stage, spec.tag);
		invoke(compiler, ["build", "-", "-o", binary], policy, { timeout: 30000 });
		let text = `${tableHeader(policy, spec)}\n`;
		for (const [frame, expected] of spec.frames()) {
			const reply = invoke(binary, [], frame, { env: {} });
			if (reply !== `${expected}\n`) throw new Error(`Wrong native Blood verdict for ${frame}`);
			text += `${frame} ${reply}`;
		}
		const file = join(stage, basename(spec.table));
		writeFileSync(file, text, { flag: "wx" });
		checkedTable(readFileSync(file, "utf8"), readFileSync(spec.source), spec);
	}
	for (const { table } of specs) {
		renameSync(join(stage, basename(table)), table);
		console.log(`Built ${table} (sha256 ${digest(readFileSync(table))}) with bloodc ${compilerHash}`);
	}
} finally {
	rmSync(stage, { recursive: true, force: true });
}
