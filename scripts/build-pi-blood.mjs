// Package only the Blood tools and VM, not the fork's CLI, provider runtime or scheduler.
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";

if (process.argv.length !== 3) throw new Error("Usage: node scripts/build-pi-blood.mjs NEW_DIRECTORY");
const target = resolve(process.argv[2]);
const root = resolve(import.meta.dirname, "..");
const compiler = join(root, "compiler/target/release/bloodc");
const help = execFileSync(compiler, ["--help"], { encoding: "utf8" });
if (!help.includes("pi-vm")) throw new Error("Build the Bloodborne compiler with pi-vm support first");

// Never update an installed package in place while Pi might be loading it.
await mkdir(target, { mode: 0o700 });
await build({
	entryPoints: [join(root, "packages/coding-agent/examples/extensions/pi-blood.ts")],
	bundle: true,
	platform: "node",
	format: "esm",
	external: ["@earendil-works/pi-coding-agent", "typebox"],
	outfile: join(target, "index.js"),
});
await copyFile(compiler, join(target, "bloodc"));
const manifest = {
	name: "pi-blood",
	private: true,
	type: "module",
	keywords: ["pi-package"],
	pi: { extensions: ["./index.js"] },
};
await writeFile(join(target, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Built pi-blood in ${target}`);
