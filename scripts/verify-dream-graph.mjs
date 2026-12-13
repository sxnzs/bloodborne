import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { admitGraph, emitGraph } from "./dream/graph.mjs";

const source = readFileSync(new URL("../packages/agent/blood/count-exports.blood", import.meta.url), "utf8");
const frame = emitGraph(source);
const scope = { grants: new Set(["bgrep", "bawk"]), files: new Set(["fixture.ts"]) };
const execute = admitGraph(frame, scope);
const calls = [];
const empty = (request) => {
	calls.push(request);
	return "";
};
assert.equal(execute(empty), "0\n");
assert.deepEqual(calls, [{ tool: "bgrep", piped: false, args: ["-n", "--", "^export ", "fixture.ts"] }]);
console.log("PASS: empty branch skips aggregation");

const filtered = emitGraph(`fn main() needs { Tools, Output } {
	let lines = search("λ", "fixture.ts")
	let subset = matches(lines, "ok")
	print(fields(subset, "END {print NR}"))
}`);
const requests = [];
const replies = ["1:λ ok\n2:λ\n", "1:λ ok\n", "1\n"];
const result = admitGraph(filtered, scope)((request) => {
	requests.push(request);
	return replies.shift();
});
assert.equal(result, "1\n");
assert.deepEqual(requests, [
	{ tool: "bgrep", piped: false, args: ["-n", "--", "λ", "fixture.ts"] },
	{ tool: "bgrep", piped: true, args: ["1:λ ok\n2:λ\n", "--", "ok"] },
	{ tool: "bawk", piped: true, args: ["1:λ ok\n", "END {print NR}"] },
]);
console.log("PASS: three-node pipeline follows compiler dependencies");

for (const invalid of [
	source.replace("Tools, ", ""),
	source.replace("fixture.ts", "../fixture.ts"),
	source.replace("END {print NR}", "arbitrary program"),
	source.replace('println("0")', 'print(disk("."))'),
	"fn main() needs { Output } { while true { println(0) } }",
	"x".repeat(65537),
]) assert.throws(() => emitGraph(invalid));
console.log("PASS: invalid effects, paths, transformations, alternate branches, loops and oversized input rejected");

const changes = [
	(graph) => { graph.version = 2; },
	(graph) => { graph.steps[0].path = "other.ts"; },
	(graph) => { graph.steps[0].path = "../fixture.ts"; },
	(graph) => { graph.steps[0].pattern = "x".repeat(4097); },
	(graph) => { graph.steps[1].empty = []; },
	(graph) => { graph.steps[1].nonempty[0].op = "edit"; },
	(graph) => { graph.steps[1].nonempty[0].input = 1; },
	(graph) => { graph.steps[1].nonempty[0].args = ["extra"]; },
	(graph) => { graph.steps[1].empty[0] = { op: "output", input: 1, newline: false }; },
	(graph) => { graph.steps.unshift(...Array(31).fill(graph.steps[0])); },
];
calls.length = 0;
for (const change of changes) {
	const graph = JSON.parse(frame);
	change(graph);
	assert.throws(() => admitGraph(JSON.stringify(graph), scope)(empty), /Dream:/);
}
assert.throws(() => admitGraph(frame, { ...scope, grants: new Set(["bgrep"]) })(empty), /denied bawk/);
assert.equal(calls.length, 0);
console.log(`PASS: ${changes.length} mutated graphs and missing downstream grant rejected before dispatch`);

scope.files.clear();
assert.throws(() => execute(empty), /file not granted/);
assert.equal(calls.length, 0);
scope.files.add("fixture.ts");
assert.throws(() => execute(() => "λ".repeat(32769)), /oversized/);
assert.throws(() => execute(() => "x".repeat(65536)), /argument limit/);
assert.throws(() => execute((request) => {
	calls.push(request.tool);
	scope.grants.delete("bawk");
	return "1:export a\n";
}), /denied bawk/);
assert.deepEqual(calls, ["bgrep"]);
console.log("PASS: file and tool revocation, UTF-8 output and argument limits");
