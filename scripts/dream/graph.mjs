import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { invoke } from "./runtime.mjs";

export const planCompiler = process.env.DREAM_BLOODC ??
	fileURLToPath(new URL("../../compiler/target/release/bloodc", import.meta.url));

function requirePlan(ok, reason) {
	if (!ok) throw new Error(`Dream: ${reason}`);
}

function shape(node, keys) {
	requirePlan(node && typeof node === "object" && !Array.isArray(node) &&
		Object.keys(node).length === keys.length && keys.every((key) => Object.hasOwn(node, key)), "invalid fields");
}

function text(value, limit = 4096) {
	requirePlan(typeof value === "string" && value.isWellFormed() && !value.includes("\0") &&
		Buffer.byteLength(value) <= limit, "invalid or oversized text");
	return value;
}

export function emitGraph(source) {
	requirePlan(isAbsolute(planCompiler), "compiler path must be absolute");
	return invoke(planCompiler, ["emit-plan", "-"], text(source, 65536), { env: {}, maxBuffer: 512 * 1024 });
}

/** Validate both branches and capture only typed operands. The host owns file access and cumulative budgets. */
export function admitGraph(frame, { grants, files }) {
	const graph = JSON.parse(text(frame, 512 * 1024));
	shape(graph, ["version", "steps"]);
	requirePlan(graph.version === 1, "unsupported version");
	let calls = 0;

	function authorize(tool, path) {
		requirePlan(grants.has(tool), `denied ${tool}`);
		if (path !== undefined) requirePlan(files.has(path), "file not granted");
	}

	function block(steps, base, branch) {
		requirePlan(Array.isArray(steps) && steps.length > 0 && steps.length <= 33, "invalid block");
		const operations = [];
		for (const node of steps.slice(0, -1)) {
			requirePlan(++calls <= 32, "call limit");
			const { op, input, pattern, path } = node;
			if (op === "search") {
				shape(node, ["op", "pattern", "path"]);
				text(pattern);
				requirePlan(text(path) && !/[/\\:]/.test(path) && ![".", "..", "-"].includes(path), "invalid path");
				authorize("bgrep", path);
				operations.push((_, call) => call("bgrep", false, ["-n", "--", pattern, path], path));
			} else {
				checkRef(input, base + operations.length);
				if (op === "filter") {
					shape(node, ["op", "input", "pattern"]);
					text(pattern);
					authorize("bgrep");
					operations.push((values, call) => call("bgrep", true, [values[input], "--", pattern]));
				} else {
					requirePlan(op === "count", "unknown operation");
					shape(node, ["op", "input"]);
					authorize("bawk");
					operations.push((values, call) => call("bawk", true, [values[input], "END {print NR}"]));
				}
			}
		}
		const end = steps.at(-1);
		const { op, input, newline } = end;
		const size = base + operations.length;
		let finish;
		if (op === "ifEmpty" && !branch) {
			shape(end, ["op", "input", "empty", "nonempty"]);
			checkRef(input, size);
			const empty = block(end.empty, size, true);
			const nonempty = block(end.nonempty, size, true);
			finish = (values, call) => (values[input] === "" ? empty : nonempty)(values, call);
		} else {
			requirePlan(typeof newline === "boolean", "invalid newline");
			const suffix = newline ? "\n" : "";
			if (op === "literal") {
				shape(end, ["op", "text", "newline"]);
				const literal = text(end.text);
				finish = () => literal + suffix;
			} else {
				requirePlan(op === "output", "invalid terminal");
				shape(end, ["op", "input", "newline"]);
				checkRef(input, size);
				finish = (values) => values[input] + suffix;
			}
		}
		return (values, call) => {
			for (const operation of operations) values.push(operation(values, call));
			return finish(values, call);
		};
	}

	const execute = block(graph.steps, 0, false);
	requirePlan(calls > 0, "empty graph");
	return (dispatch) => text(execute([], (tool, piped, args, path) => {
		authorize(tool, path);
		requirePlan(args.reduce((total, arg) => total + Buffer.byteLength(arg), 0) <= 65536, "argument limit");
		return text(dispatch({ tool, piped, args }), 65536);
	}), 65536);
}

function checkRef(input, size) {
	requirePlan(Number.isInteger(input) && input >= 0 && input < size, "invalid dependency");
}
