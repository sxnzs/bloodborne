import assert from "node:assert/strict";
import createHost from "./host.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const fail = reason => { throw new Error(reason); };
let invoked = 0;
const bounded = createHost({
  bgrep: async () => { invoked++; return { output: "", exit_code: 1 }; },
}, String, fail);
for (let i = 0; i < 32; i++) await bounded("bgrep", [], false);
await assert.rejects(bounded("bgrep", [], false), /host_step_limit/);
assert.equal(invoked, 32);
const limited = createHost({ bjq: async () => ({ truncated: true }) }, String, fail);
await assert.rejects(limited("bjq", [], false), /truncated_tool_output/);
const bgrepError = createHost({
  bgrep: async () => ({ output: "permission denied", exit_code: 1 }),
}, String, fail);
await assert.rejects(bgrepError("bgrep", [], false), /tool_failed/);
const readCalls = [];
const reader = createHost({
  read: async (req) => { readCalls.push(req); return "hello\n"; },
}, String, fail);
assert.equal(await reader("read", [{ text: "a.txt" }], false), "hello\n");
assert.equal(await reader("read", [{ text: "a.txt" }, { text: "2" }, { text: "5" }], false), "hello\n");
assert.deepEqual(readCalls, [{ path: "a.txt" }, { path: "a.txt", offset: 2, limit: 5 }]);
await assert.rejects(reader("read", [{ text: "a.txt" }, { text: "0" }], false), /invalid_tool_argument/);
console.log("PASS call limit, truncated output, bgrep exit-1 errors, and read requests");

const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = process.argv[2];
assert(sdk, "Pass the installed pi-coding-agent directory");
const {
  createAgentSession, createCodemodeExtension, DefaultResourceLoader,
  getAgentDir, SessionManager, SettingsManager,
} = await import(resolve(sdk, "dist/index.js"));
const { runToolCall } = await import(resolve(sdk, "../pi-agent-core/dist/index.js"));
const settingsManager = SettingsManager.create(root);
const calls = [];
const resourceLoader = new DefaultResourceLoader({
  cwd: root, agentDir: getAgentDir(), settingsManager,
  extensionFactories: [
    createCodemodeExtension(),
    pi => pi.on("tool_call", event => {
      calls.push(event.toolName);
      if (event.toolName === "bash" && event.input.command.includes("BLOOD_GUARD_TEST"))
        return { block: true, reason: "test block" };
    }),
  ],
});
await resourceLoader.reload();
const sessionManager = SessionManager.inMemory(root);
const assistantMessage = {
  role: "assistant", api: "test", provider: "test", model: "test", content: [],
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason: "toolUse", timestamp: Date.now(),
};
sessionManager.appendMessage(assistantMessage);
const { session } = await createAgentSession({cwd: root, resourceLoader, settingsManager, sessionManager});
let counter = 0;
async function submit(code, expected, error = false) {
  const { agent } = session;
  const toolCall = {type:"toolCall", id:"pi-check-" + (++counter), name:"codemode", arguments:{code}};
  const result = await runToolCall(toolCall, {
    context: agent.state, tools:agent.state.tools, assistantMessage,
    beforeToolCall: agent.beforeToolCall, afterToolCall: agent.afterToolCall,
    signal: AbortSignal.timeout(15000),
  });
  const output = result.result.content.map(x=>x.text).join("\n");
  assert.equal(result.isError, error, output);
  assert.match(output, expected);
  console.log("PASS", counter, output.slice(0, 190));
}
try {
  await session.bindExtensions({});
  await submit(await readFile(new URL("examples/survey.blood", import.meta.url), "utf8"),
    /Blood files: [1-9]\d*\s+Entry points: [1-9]\d*\s+Disk bytes: [1-9]\d*/);
  for (const name of ["bgrep","bdu","bjq","bfd","bawk"]) assert(calls.includes(name), name);
  assert.equal(calls.filter(n=>n==="bash").length,6);
  await submit('// @options: {"timeout_ms":10000}\n// blood\nfn main() needs { Tools, Output } { println(matches("abc", "nope").len()) }', /Output:\s*0/);
  await submit('// blood\nfn main() needs { Output } { print(search("x", ".")) }', /needs \{ Tools \}/, true);
  await submit('// blood\nfn main() needs { Tools, Output } { print(matches("hi", "BLOOD_GUARD_TEST")) }', /test block/, true);
  await submit('// blood\nfn main() needs { Tools, Output } { print(json("{", ".")) }', /tool_failed/, true);
  await submit('// blood\nfn main() needs { Output } { println(6 * 7) }', /Output:\s*42/);
  await submit('return (await tools.bjq({args:[".n"],stdin:JSON.stringify({n:43})})).output', /Output:\s*43/);
  console.log("All Pi Code Mode checks passed");
} finally {
  session.dispose();
}
