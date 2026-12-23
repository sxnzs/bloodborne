# Bloodborne

<p align="center">
  <img alt="Bloodborne Lantern Hunter mascot" src="art/mascot/lantern-hunter.png" width="200">
</p>

This guide covers the earlier TypeScript and `bloodc` fork at the repository root. If you are looking for the standalone native binary, see [`blood/README.md`](blood/README.md).

After [setup](#build-and-verify-without-a-pi-profile), run `./bloodborne` from the checkout or `bloodborne` from your project if the launcher is on your `PATH`. This launcher loads checked tables for turn scheduling, replaces `grep`, `find`, and `ls` with the five native Blood CLI tools, and uses atomic writes for `write` and `edit`. It also enables `blood_scout`, legacy JavaScript `codemode`, and the opt-in **Hunt Mode** VM tool (`--tools +blood`, covering the five CLI tools plus `read_file` and `read_lines`).

Bloodborne shares your Pi profile, sessions, skills, theme settings, and extensions. Run `/blood-status` inside a session to inspect tool overrides, binary availability, and Blood VM state. Use `pi` to start the managed upstream installation.

## Install the Hunt Mode plugin in upstream Pi

Use `pi-blood` to get `blood` (Hunt Mode), `blood_scout`, `/blood-status` and the five [Blood commands](https://blood-lang.org/) without switching to the fork's agent loop. The plugin uses Pi's built-in Code Mode (`--tools +codemode`). It does not install a second JavaScript runtime, change Pi's scheduler or enable single-file `--hunt-file`.

After the [full build](#build-and-verify-without-a-pi-profile), choose a **new** directory for the local package. The builder bundles the extension and copies the host-specific VM binary there. The five CLI binaries stay in `~/.local/bin` or `BLOODBORNE_BIN_DIR`.

```sh
plugin="$HOME/.local/share/pi-blood"
node scripts/build-pi-blood.mjs "$plugin"
node scripts/verify-pi-blood.mjs "$plugin"
pi install "$plugin"
pi --tools +codemode
```

To enable Code Mode persistently, add `"defaultTools": ["+codemode"]` to `~/.pi/agent/settings.json` and run `/reload`. Do not load two sets of wrappers: if you have `~/.pi/agent/extensions/blood.ts`, add `"-extensions/blood.ts"` to the `extensions` list to exclude it. With the shared profile, `bloodborne` registers the five native CLI tools, model-only Scout, and VM itself, so the plugin returns early when `BLOODBORNE=1`. To roll back, run `pi remove "$plugin"`, remove the exclusion if added, and reload.

In upstream Pi, all seven tools work directly or inside Code Mode. `await api("blood_cli")` lists the commands. They return `{ output, exit_code, truncated }` rather than the legacy wrapper's text. `blood` and `blood_scout` return text. Example Code Mode script:

```js
const hits = await tools.bgrep({ args: ["-n", "TODO", "src"] });
if (hits.truncated || hits.exit_code > 1) throw Error("Incomplete search");
return hits.exit_code === 1 ? [] : hits.output.trimEnd().split("\n").slice(0, 5);
```

Commands accept literal `args`, optional `stdin` (1 MiB) and `timeout` (1–60 seconds). Results are capped at 2,000 lines or 50 KiB; process buffer overflow is an error. The plugin uses `execFile` with an empty environment, not Bash. Apply permission rules to the five tool names, not just `bash` or `read`. The plugin forces `bawk -safe` and blocks self-update, `bfd` execution and `bdu` export flags. It is not a filesystem sandbox.

## Compact tool declarations

With `blood` active, `BLOODBORNE_COMPACT=1` omits the five native command schemas, snippets and guidelines from model requests. Blood still lists helpers for callable tools. Scout and Blood can still call the wrappers through the same permission checks. This saves prompt space, not permissions. Leave it unset to advertise direct CLI calls.

For a small search-and-edit session with direct wrappers such as `pi-blood` installed:

```sh
BLOODBORNE_COMPACT=1 ./bloodborne --tools read,edit,blood,blood_scout,bgrep,bfd
```

The explicit tool list also leaves out Pi's `grep`, `find`, `ls` and shell. The model sees four declarations. Include `bdu,bjq,bawk` in the list if you need their helpers. This preset is not for the Bash-backed checkout wrappers, which need `bash` active.

## Native text reads

The launcher loads the checkout's trusted `bread.node` once on the main thread. For a nonempty regular file up to 50 KiB, `read` checks access and reads directly into a bounded buffer with a 10-byte range header. Compiled [Blood](packages/agent/blood/bread.blood) selects lines in 32-byte blocks without a subprocess or a JavaScript decode of the full input. It receives no path or file handle. Pi still applies transcript limits. Large files and files reporting zero size keep streaming. Images, custom read operations and invalid UTF-8 keep their existing handling.

The [Node-API adapter](scripts/dream/bread-node.rs) runs synchronously with a 150,000-instruction budget. Cancellation is checked around the file reads, not inside that bounded call. The add-on runs inside Node's process, so build it only from a trusted checkout. A load error or Blood trap fails the operation; the launcher never loads a module named by an environment variable. Model-written programs still run in the separate VM. Hosts without the preload can run the standalone `bread` executable instead.

After building, compare both paths against Pi without a model:

```sh
node scripts/verify-bread.mjs
node --import ./scripts/bloodborne-reader.mjs scripts/verify-bread.mjs
node scripts/benchmark-bread.mjs
```

The benchmark times warmed local `read` calls, alternating Pi with each Blood path and checking the result after timing. It excludes startup and does not measure a complete agent turn.

With `./bloodborne --tools +blood`, use `allow: ["read"]` and pass a 1-based offset and line count as decimal strings:

```blood
fn main() needs { Tools, Output } {
    println(line_count(read_lines("bloodborne", "1", "2")))
}
```

This prints `2`. The built-in reader keeps continuation hints in the transcript, not in the requested text. The VM rejects truncated reads instead of processing incomplete input. Use `read_file(path)` for small complete files.

## Native edits and writes

The launcher keeps the `edit` and `write` tool names and permission hooks. For local files, the trusted `splice` program assembles up to 32 disjoint edits when the original and final files each fit 64 KiB, including the BOM. The trusted `bwrite` program checks a length-prefixed UTF-8 frame and writes up to 64 KiB. Larger operations keep the host's atomic writer. Custom filesystem adapters and stock Pi do not need either executable.

The host opens a temporary file beside the target. Blood gets the input on stdin and the temporary file on stdout, not the destination path. The host checks the staged bytes against the requested content or edit preview, rechecks the source for edits, then renames the file. A native failure or mismatch stops the operation without retrying through another writer. Hunt Mode keeps its separate single-file edit checks. Model-written VM programs cannot invoke `edit` or `write`.

After building, run `node scripts/verify-bwrite.mjs` and `node scripts/verify-splice.mjs` to exercise these paths in temporary directories.

## Run a Blood program

Ask the agent: “Use blood to count TODO lines in src, and return only the count.” The direct tool accepts:

```json
{
  "source": "fn main() needs { Tools, Output } { println(count_literal(\"TODO\", \"src\")) }",
  "allow": ["bgrep"]
}
```

**`allow` restricts tool names, not file paths, arguments, or what a command can do.** Keep your permission guard in place. Do not pass secrets into pipelines: input may appear in command history.

- **Before execution**, the compiler checks effects and the VM checks `allow` across all reachable functions.
- **At dispatch**, the VM sends each request back to Pi. Pi independently checks the tool name and runs the registered extension through its normal nested permission hooks.
- **Per program**, the VM allows 32 tool calls, 64 call frames, one million instructions, and 64 KiB of output. Pi sets a 60-second deadline. These limits do not cap the number of tools an assistant turn can request.

`count_literal(text, path)` counts matching lines, not occurrences. For `TODO TODO` it returns one. It asks `bgrep` for one count per matching file, so large matches don't fill the VM's 64 KiB reply budget. The counts themselves still have to fit the wrapper and VM limits. Use `search(regex, path)` when you need the matching lines and `line_count(text)` to count records already in the VM, including an unterminated final line. Neither count needs `bawk` or stdin.

Blood accepts both the checkout wrappers' structured results and the local argv-only wrappers' text results. Only wrappers with an explicit stdin parameter support `matches`, `fields` or `json`. Unsupported pipes fail before dispatch to that wrapper.

## Summarize a package in one call

Ask the agent to run this with `allow: ["bjq", "bfd", "bgrep", "bawk", "bdu"]`. It works with either wrapper setup, without piping file contents through the VM.

```blood
fn main() needs { Tools, Output } {
    let dir = "packages/agent/src"
    print(json_file("packages/agent/package.json", ".name"))
    println(line_count(files("[.]ts$", dir)))
    println(count_literal("runAgentLoop", dir))
    print(fields_file("packages/agent/src/agent.ts", "END { print NR }"))
    print(disk_summary(dir))
}
```

This returns the package name, TypeScript file count, matching line count, record count for `agent.ts`, and disk totals. `json_file` and `fields_file` filter at the file using `bjq -r` and `bawk -safe`, so only their output needs to fit the tool limits. `files` still returns a list to the VM; narrow the directory for large trees. `disk_summary` omits ranked paths; use `disk` for the full ranking output.

## Scout a symbol

Ask “Use `blood_scout` to trace `runAgentLoop` in `packages/agent`.” The model can request this directly, without writing code:

```json
{ "symbol": "runAgentLoop", "path": "packages/agent" }
```

The [Scout implementation](packages/coding-agent/src/extensions/codemode/blood-cli.ts) searches code and test paths in parallel. It includes likely non-test declarations with two lines of context after each. Test doubles stay in the test sample rather than displacing the implementation. Scout tries filenames only if neither search finds a match. The agent gets one compact result.

Scout runs only when requested. Both `bgrep` and `bfd` must be callable for the model to see Scout. Pi checks permissions on each nested call.

Use an ASCII identifier and a directory. This is a sample, not a language index: each search takes up to two hits per file, long lines may be omitted, and test paths and definitions are heuristics. Narrow the directory if a wrapper truncates results or a reply exceeds the VM's 64 KiB limit. Verify the actual file before editing.

## Agent loop

Before the CLI starts, `bloodborne` loads two checked policy tables:

- [turn.blood](packages/agent/blood/turn.blood) decides whether to halt, finish, dispatch, or reject truncated calls. It also decides whether a completed batch needs another request and which queue to poll next.
- [agent.blood](packages/agent/blood/agent.blood) selects where to resume, whether to recheck steering after preparation, how to update tool declarations, and whether to run a batch sequentially or in parallel.

TypeScript still streams provider responses, maintains the transcript, validates arguments, applies permission and cancellation checks, executes tools and awaits hooks. Only flags and tags enter policy lookups. A large batch is reduced four flags at a time without splitting dispatch. The loop does not spawn a worker, compile code or call the model-written `blood` tool to schedule a turn.

Start a new `bloodborne` process after rebuilding. The managed `pi` command and direct imports of `pi-agent-core` keep the TypeScript policy.

## Hunt Mode

Use Hunt Mode (`--hunt-file`) for read-only native Blood scripting on one public file. Outside `--hunt-file`, `blood` runs Hunt Mode VM programs and `codemode` runs legacy JS scripting. The combined build below compiles the native Hunt programs. Only build from a trusted checkout.

```sh
./bloodborne --hunt-file README.md --tools hunt
```

**The full file may appear in the answer.** Do not point `--hunt-file` at private material. Use a trusted workspace and binary directory.

- **Scope:** `--hunt-file` must come first. Supply one UTF-8 filename in the current directory, not a path. It replaces `codemode` and `blood` with `hunt` for that session. Other tools retain their own permissions. `--tools hunt` requests only Hunt.
- **Execution:** Hunt supports search, filters, line counts, and a final branch on an empty result. It never executes model code as a native binary or falls back to JavaScript.
- **Limits:** Hunt rejects links, non-text input, files and outputs over 64 KiB, and plans over 32 calls.
- **Permissions:** Pi checks `dream_bgrep` and `dream_bawk` as nested calls. They run trusted binaries directly and pass file data over stdin, not through shell arguments. Rules specific to `bash` or `read` do not cover them. Configure policy for the nested names before broader use.

If `edit` is enabled separately, its existing host checks still control writes. For the selected file, trusted Blood assembles up to 32 replacements and the host checks the result against the normalized preview before rereading the file. Hunt cannot call `edit`. See the [runtime notes](artifacts/DREAM.md) for limitations.

## Build and verify without a Pi profile

Use Bash, Node 26, npm, Python 3 and a Rust 2024 toolchain with Cargo, rustfmt, Clippy and a system linker. The launcher uses `compiler/target/release/bloodc` from this checkout. The five external tools `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` must be in `~/.local/bin` or a trusted absolute directory named by `BLOODBORNE_BIN_DIR`.

From the checkout root, install dependencies and use the provider data published with Pi 1.9.1. `npm run hydrate:model-data` fetches today's catalog, which can omit models referenced by this fork's tests. For an offline build, supply the matching `packages/ai/src/providers/data` directory, including `.manifest.json`, yourself.

```sh
npm ci --ignore-scripts
if [ ! -d packages/ai/src/providers/data ]; then
  out=$(mktemp -d)
  npm pack --ignore-scripts --pack-destination "$out" @earendil-works/pi-ai@1.9.1
  tar -xzf "$out/earendil-works-pi-ai-1.9.1.tgz" -C packages/ai/src/providers \
    --strip-components=3 package/dist/providers/data
  rm "$out/earendil-works-pi-ai-1.9.1.tgz" && rmdir "$out"
fi
npm run check:model-data
```

For the full build and verification:

```sh
npm run build:bloodborne
npm run verify:bloodborne
```

The verifier creates a temporary Pi profile, uses the built-in native Blood CLI tools, and runs an in-memory session without a live provider. It checks all five commands and verifies zero Bash starts. A missing downstream capability must stop the entire pipeline before the first tool call. A blocked nested request must reach no later tool.

To use the wrappers interactively on a fresh profile, run `./bloodborne -e ./packages/coding-agent/examples/extensions/blood-tools.ts`. Do not load them alongside another extension that already registers the same tools.

## Local profile smoke test

For argv-only tools, check Scout, in-VM counting and the five-tool package summary against your trusted extension in isolation. Substitute the path to your extension. Omit `--wrappers` to use the checkout wrappers. Add `--grep` to compare result bytes against Pi's `grep` on a 42-hit fixture (requires ripgrep). This compares a sample against all hits, not speed or completeness.

```sh
BLOODBORNE_BLOODC="$PWD/compiler/target/release/bloodc" node --import ./scripts/bloodborne-loop.mjs \
  scripts/verify-scout.mjs --wrappers ~/.pi/agent/extensions/blood.ts
```

For the native plugin use `scripts/verify-pi-blood.mjs` above. If your profile instead supplies the Bash-backed pipeline wrappers, themes, and the `debug` and `ui-design` skills, run `BLOODBORNE_BLOODC="$PWD/compiler/target/release/bloodc" node scripts/verify-blood.mjs --profile` to check the local skills, themes and tool integration instead of the isolated setup.

Run `./bloodborne --help` from the checkout. To make the command available from other directories, run `ln -s "$PWD/bloodborne" "$HOME/.local/bin/bloodborne"` once.

## Build and replay the turn table

`npm run build:bloodborne` runs the [native generator](scripts/build-turn-table.mjs) before building Pi. It checks 62 native answers for `turn.table` and 20 for `agent.table`, then publishes both data files in `.artifacts/dream/` by rename. To rebuild only the tables after changing either policy, use `node scripts/build-turn-table.mjs` with the trusted compiler built and the Rust compiler directory first on `PATH`.

The [launcher preload](scripts/bloodborne-loop.mjs) checks both policy digests and every row before installing the scheduler. A missing, stale or invalid table stops startup. To compare the live agent loop with and without the Blood policy using a faux provider, run:

```sh
node --permission --allow-fs-read=. --disallow-code-generation-from-strings scripts/verify-agent-loop.mjs
```

The separate [offline comparison controller](scripts/dream/turn-built.mjs) exports `decideTurn(frame)` and `runTableLoop` and requires only `turn.table`. The archived table below is sufficient for that comparison, not for launching `bloodborne`.

For replay only, you can skip the full build, Rust and the five external tools. After installing dependencies and provider data above, build the four required workspaces and explicitly select the archived table on a fresh checkout:

```sh
npm -w packages/telemetry run build
npm -w packages/schema run build
npm -w packages/ai run build:offline
npm -w packages/agent run build
mkdir -p .artifacts/dream
test -e .artifacts/dream/turn.table || cp artifacts/verify/pi-blood/table/turn.table .artifacts/dream/
```

After either build, replay all 31 conversations without a profile or a live model. The verifier compares synchronous and promise-based decisions with Pi's events and checks the frozen export, including all 244 policy requests and answers:

```sh
node --permission --allow-fs-read=. --disallow-code-generation-from-strings scripts/verify-turn-table.mjs
```

To measure Pi against the actual file, including loading and validation in fresh processes:

```sh
out=$(mktemp -d)
PATH="$(dirname "$(rustup which rustc)"):$PATH" node scripts/verify-turn.mjs \
  --table-benchmark "$out/measurements.json"
```

The full verifier builds the comparison engines and checks the frozen trace before timing. Only Pi and the table run during this benchmark. See the [paired results, controls and audit](artifacts/verify/pi-blood/table/README.md). Use a new output path and only one benchmark option per run.

## Compare complete offline conversations

After the combined build, run from the checkout root with the Rust compiler directory first on `PATH`:

```sh
out=$(mktemp -d)
PATH="$(dirname "$(rustup which rustc)"):$PATH" node scripts/verify-turn.mjs \
  --trace "$out/conversations.json" --benchmark "$out/measurements.json"
```

Omit both flags for just the correctness checks included in `npm run verify:bloodborne`. Both output paths must be new. The harness compares the full messages sent to Pi's faux provider, streamed events, queue reads, synthetic tool invocations and returned history. It uses no account, session files or live provider. Only the checked-in turn policy is compiled. The checks include a persistent native worker, malformed messages and worker failure before and after dispatch.

The optional benchmark measures in-process decisions and runs 3,200 separate fresh-process trials. A successful exit means the checks passed and the requested measurements completed, not that the candidate met the performance limit. See [results and limits](artifacts/verify/pi-blood/turns/README.md).

### Benchmark the persistent worker

Run on an idle machine with `/bin/ps` and `/usr/bin/time` (macOS or GNU time on Linux). Use the same build as above.

```sh
out=$(mktemp -d)
PATH="$(dirname "$(rustup which rustc)"):$PATH" node scripts/verify-turn.mjs \
  --trace "$out/conversations.json" --worker-benchmark "$out/measurements.json"
```

This run checks the frozen conversation digest before measuring. It compares Pi (`ts`), the original grouped table (`fold`), the built file (`seed`) and one native process answering every decision (`worker`). Only `worker` crosses a process boundary during a turn. The benchmark measures all 31 warm workloads and repeats the original eight in fresh processes. Separate memory trials include both the host and worker. The [original worker study](artifacts/verify/pi-blood/worker/README.md) used inline answers. The [file comparison](artifacts/verify/pi-blood/table/README.md) also balances engine order across rounds.

## Compare Blood with Pi Code Mode

This benchmark expects the Bash-backed wrappers, not `pi-blood`. After the build, run `node scripts/benchmark-blood.mjs` from the checkout. It uses the local profile and an in-memory session without contacting a model. Each task gets one warmup per variant and 12 timed runs in rotating order. The script checks the answers and nested calls, and requires identical shell commands for Blood and Code Mode. The separate **JS inline** rows let Code Mode skip a subprocess by doing the final operation in JavaScript.

For complete tasks with a live model, see the [paired CLI pilot](artifacts/verify/agent-baseline/README.md). The [local results](artifacts/verify/blood-benchmark.log) measure offline tool execution, not a full agent turn. Token counts use Pi's estimate of the tool call and visible result, including the Code Mode header. They exclude the system prompt, tool definitions and model reasoning. Passing checks show that the supplied programs work, not how often a model writes the right program.
