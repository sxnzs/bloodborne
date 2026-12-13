/** Load with bloodborne -e ./packages/coding-agent/examples/extensions/blood-tools.ts on a fresh profile. */
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { createBashToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const commands = {
	bgrep: "Search text. Exit 1 means no matches.",
	bfd: "Find files and directories.",
	bdu: "Measure disk usage without the TUI.",
	bjq: "Filter JSON or NDJSON.",
	bawk: "Process text with awk programs.",
};

function quote(value: string): string {
	if (value.includes("\0")) throw new Error("Shell arguments cannot contain NUL bytes");
	return `'${value.replaceAll("'", "'\\''")}'`;
}

export default function bloodTools(pi: ExtensionAPI) {
	const binDir = process.env.BLOODBORNE_BIN_DIR ?? join(homedir(), ".local", "bin");
	if (!isAbsolute(binDir)) throw new Error("BLOODBORNE_BIN_DIR must be an absolute path");
	const { outputSchema } = createBashToolDefinition(process.cwd());
	const namespace = { name: "blood", description: "Blood CLI tools. Pass literal arguments and optional text input." };
	for (const [name, description] of Object.entries(commands)) {
		const executable = join(binDir, name);
		pi.registerTool({
			name,
			label: name,
			description,
			namespace,
			exposure: "codemode",
			reachesTools: () => ["bash"],
			parameters: Type.Object({
				args: Type.Array(Type.String()),
				stdin: Type.Optional(Type.String()),
				timeout: Type.Optional(Type.Integer({ minimum: 1 })),
			}),
			outputSchema,
			async execute(_id, { args, stdin, timeout }, signal, onUpdate, ctx) {
				const argv = name === "bdu" ? [executable, "--no-tui", ...args] : [executable, ...args];
				const input = stdin === undefined ? "" : `printf '%s' ${quote(stdin)} | `;
				const command = input + argv.map(quote).join(" ");
				const { result, isError } = await ctx.executeTool("bash", { command, timeout }, { signal, onUpdate });
				return { ...result, isError };
			},
		});
	}
}
