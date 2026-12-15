// Entry point for the standalone package built by scripts/build-pi-blood.mjs.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerBlood } from "../../src/extensions/codemode/blood.ts";
import { registerBloodCliTools, registerBloodScout } from "../../src/extensions/codemode/blood-cli.ts";

export default function bloodPlugin(pi: ExtensionAPI) {
	// Bloodborne registers the five native Blood CLI tools, Scout, and Blood VM natively.
	if (process.env.BLOODBORNE === "1") return;
	const root = dirname(fileURLToPath(import.meta.url));
	registerBloodCliTools(pi);
	registerBloodScout(pi, { exposure: "direct" });
	registerBlood(pi, { compiler: join(root, "bloodc"), defaultActive: true });
}
