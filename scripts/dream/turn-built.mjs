// Opt-in checkout entry point. Admit the entire build once, before any conversation can start.
import { readFileSync } from "node:fs";
import { runBloodLoop } from "./turn-loop.mjs";
import { grouped } from "./turn-policy.mjs";
import { checkedTable, turnSource, turnTable } from "./turn-table.mjs";

function load() {
	try {
		return checkedTable(readFileSync(turnTable, "utf8"), readFileSync(turnSource));
	} catch (cause) {
		throw new Error("Cannot load the Blood turn table. Run npm run build:bloodborne.", { cause });
	}
}

export const decideTurn = grouped(load());
export const runTableLoop = runBloodLoop.bind(null, decideTurn);
