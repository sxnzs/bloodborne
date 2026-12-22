/**
 * Compact TUI presentation for the native Blood CLI tools and `blood_scout`.
 */

import { Text } from "@earendil-works/pi-tui";
import type { TSchema } from "typebox";
import type { ToolDefinition, ToolRenderResultOptions } from "../../core/extensions/types.ts";
import { getTextOutput, invalidArgText, shortenPath, str } from "../../core/tools/render-utils.ts";
import { formatSize } from "../../core/tools/truncate.ts";
import { keyHint } from "../../modes/interactive/components/keybinding-hints.ts";
import type { Theme } from "../../modes/interactive/theme/theme.ts";
import type { BloodCliName } from "./blood-cli.ts";

const COLLAPSED_PREVIEW_LINES = 12;

function quoteArg(arg: string): string {
	return /[\s"'\\]/.test(arg) ? JSON.stringify(arg) : arg;
}

function formatResultPreview(
	result: {
		content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
		details?: { truncated?: boolean; exitCode?: number };
	},
	options: ToolRenderResultOptions,
	theme: Theme,
	showImages: boolean,
): string {
	const output = getTextOutput(result, showImages).trim();
	let text = "";
	if (output) {
		const lines = output.split("\n");
		const maxLines = options.expanded ? lines.length : COLLAPSED_PREVIEW_LINES;
		const shown = lines.slice(0, maxLines);
		const remaining = lines.length - shown.length;
		text += `\n${shown.map((line) => theme.fg("toolOutput", line)).join("\n")}`;
		if (remaining > 0) {
			text += `${theme.fg("muted", `\n... (${remaining} more lines,`)} ${keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
		}
	}
	const badges: string[] = [];
	if (result.details?.exitCode !== undefined && result.details.exitCode !== 0) {
		badges.push(`exit ${result.details.exitCode}`);
	}
	if (result.details?.truncated) {
		badges.push("truncated");
	}
	if (badges.length > 0) {
		text += `\n${theme.fg("warning", `[${badges.join(", ")}]`)}`;
	}
	return text;
}

interface BloodToolDetails {
	truncated?: boolean;
	exitCode?: number;
}

type BloodToolRenderers = Pick<ToolDefinition<TSchema, BloodToolDetails | undefined>, "renderCall" | "renderResult">;

/** Create compact TUI call/result renderers for one native Blood CLI tool. */
export function createBloodCliRenderers(name: BloodCliName): BloodToolRenderers {
	return {
		renderCall(args, theme, context) {
			const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
			const input = args as { args?: unknown; stdin?: unknown } | undefined;
			const argv =
				Array.isArray(input?.args) && input.args.every((item) => typeof item === "string") ? input.args : null;
			const stdin = str(input?.stdin);
			let line = theme.fg("toolTitle", theme.bold(name));
			if (argv === null) {
				line += ` ${invalidArgText(theme)}`;
			} else if (argv.length > 0) {
				line += ` ${theme.fg("accent", argv.map(quoteArg).join(" "))}`;
			}
			if (stdin) {
				line += theme.fg("muted", ` [stdin ${formatSize(Buffer.byteLength(stdin, "utf8"))}]`);
			}
			text.setText(line);
			return text;
		},
		renderResult(result, options, theme, context) {
			const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
			text.setText(formatResultPreview(result, options, theme, context.showImages));
			return text;
		},
	};
}

/** Compact TUI call/result renderers for `blood_scout`. */
export const bloodScoutRenderers: BloodToolRenderers = {
	renderCall(args, theme, context) {
		const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
		const input = args as { symbol?: unknown; path?: unknown } | undefined;
		const symbol = str(input?.symbol);
		const rawPath = str(input?.path);
		const path = rawPath !== null ? shortenPath(rawPath || ".") : null;
		const invalid = invalidArgText(theme);
		text.setText(
			`${theme.fg("toolTitle", theme.bold("blood_scout"))} ${
				symbol === null ? invalid : theme.fg("accent", symbol)
			}${theme.fg("toolOutput", ` in ${path === null ? invalid : path}`)}`,
		);
		return text;
	},
	renderResult(result, options, theme, context) {
		const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
		text.setText(formatResultPreview(result, options, theme, context.showImages));
		return text;
	},
};
