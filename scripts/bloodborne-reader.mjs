// Install only the checkout's compiled reader, never a module selected by a tool call or the environment.
import { createRequire } from "node:module";
import { isMainThread } from "node:worker_threads";
import { installBloodReader } from "../packages/coding-agent/dist/core/blood-native.js";

if (isMainThread) {
	const bread = createRequire(import.meta.url)("../.artifacts/dream/bread.node");
	if (typeof bread !== "function") throw new Error("Invalid Blood reader");
	installBloodReader(bread);
}
