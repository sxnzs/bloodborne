# Bloodborne

<p align="center">
  <img alt="Bloodborne Lantern Hunter mascot" src="artifacts/mascot/lantern-hunter.png" width="200">
</p>

After [setup](#build-and-verify-without-a-pi-profile), run `./bloodborne` from the checkout or `bloodborne` from your project if the launcher is on your `PATH`. The launcher enables the native `blood` tool in this fork of Pi v1.9.1.

Bloodborne shares your Pi profile, sessions, skills, theme settings, and extensions. Run `/blood-status` inside a session to inspect the runtime. Use `pi` to start the managed upstream installation.

## Run a Blood program

Ask the agent: “Use blood to count TODO lines in src, and return only the count.” The direct tool accepts:

```json
{
  "source": "fn main() needs { Tools, Output } { print(fields(search(\"TODO\", \"src\"), \"END {print NR}\")) }",
  "allow": ["bgrep", "bawk"]
}
```

**`allow` restricts tool names, not file paths, arguments, or what a command can do.** Keep your permission guard in place. Do not pass secrets into pipelines: input may appear in command history.

- **Before execution**, the compiler checks effects and the VM checks `allow` across all reachable functions.
- **At dispatch**, the VM sends each request back to Pi. Pi independently checks the tool name and runs the registered extension through its normal nested permission hooks.
- **Per program**, the VM allows 32 tool calls, 64 call frames, one million instructions, and 64 KiB of output. Pi sets a 60-second deadline. These limits do not cap the number of tools an assistant turn can request.

The agent loop, provider adapters and terminal UI remain TypeScript.

## Hunt Mode

Use Hunt Mode for read-only scripting on one public file. Outside Hunt Mode, `blood` runs VM programs and `codemode` runs JavaScript when enabled (for example, with `--tools +codemode`). The combined build below compiles the native Hunt programs. Only build from a trusted checkout.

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

The verifier creates a temporary Pi profile, loads the [checkout wrappers](packages/coding-agent/examples/extensions/blood-tools.ts) and runs an in-memory session without a model request. It checks all five commands and counts Bash starts. A missing downstream capability must stop the entire pipeline before the first tool call. A blocked Bash request must start no shell and reach no later tool.

To use the wrappers interactively on a fresh profile, run `./bloodborne -e ./packages/coding-agent/examples/extensions/blood-tools.ts`. Do not load them alongside another extension that already registers the same tools.

## Local profile smoke test

If your profile already supplies the wrappers, run `BLOODBORNE_BLOODC="$PWD/compiler/target/release/bloodc" node scripts/verify-blood.mjs --profile` to check the local skills, themes and tool integration instead of the isolated setup.

Run `./bloodborne --help` from the checkout. To make the command available from other directories, run `ln -s "$PWD/bloodborne" "$HOME/.local/bin/bloodborne"` once.

## Build and replay the turn table

`npm run build:bloodborne` runs the [native generator](scripts/build-turn-table.mjs) before building Pi. It compiles the checked-in [turn policy](packages/agent/blood/turn.blood) once, checks 62 native answers and publishes `.artifacts/dream/turn.table` by rename. The table is data, not a program. To rebuild only the table after changing the policy, use `node scripts/build-turn-table.mjs` with the trusted compiler built and the Rust compiler directory first on `PATH`.

The [offline entry point](scripts/dream/turn-built.mjs) checks the policy digest and every row once at import. It exports `decideTurn(frame)` and `runTableLoop`. A missing, stale or invalid table stops startup. There is no runtime compiler, worker, retry or fallback. Pi still performs all streaming, permission checks and tool work. The default loop and installed packages do not load the table.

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

After the build, run `node scripts/benchmark-blood.mjs` from the checkout. It uses the local profile and an in-memory session without contacting a model. Each task gets one warmup per variant and 12 timed runs in rotating order. The script checks the answers and nested calls, and requires identical shell commands for Blood and Code Mode. The separate **JS inline** rows let Code Mode skip a subprocess by doing the final operation in JavaScript.

For complete tasks with a live model, see the [paired CLI pilot](artifacts/verify/agent-baseline/README.md). The [local results](artifacts/verify/blood-benchmark.log) measure offline tool execution, not a full agent turn. Token counts use Pi's estimate of the tool call and visible result, including the Code Mode header. They exclude the system prompt, tool definitions and model reasoning. Passing checks show that the supplied programs work, not how often a model writes the right program.
