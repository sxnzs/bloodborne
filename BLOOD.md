# Bloodborne

Run `bloodborne` from your project. The launcher enables the native Blood tool in this local fork of Pi v1.9.1. It shares your Pi profile, sessions, skills, theme settings and extensions. Use `/blood-status` to inspect the runtime. Use `pi` for the managed installation.

Ask the agent: “Use blood to count TODO lines in src, and return only the count.” The direct tool accepts:

```json
{
  "source": "fn main() needs { Tools, Output } { print(fields(search(\"TODO\", \"src\"), \"END {print NR}\")) }",
  "allow": ["bgrep", "bawk"]
}
```

The local compiler checks effects and the VM checks the allowlist across reachable functions before execution. The VM passes requests back to Pi. Pi independently checks each tool name and runs the registered extension through its normal nested permission hooks. The allowlist restricts tool names, not filesystem paths or what a command can do. Use the existing guard. Do not pass secrets into pipelines: input may appear in command history.

The VM allows 32 tool calls, 64 call frames, one million instructions and 64 KiB of output. Pi sets a 60 second deadline. The agent loop, provider adapters and terminal UI remain TypeScript.

## Hunt Mode

The default session has `codemode` (JavaScript) and `blood` (VM). The combined build below also compiles the trusted Hunt programs. Only build from a trusted checkout.

```sh
./bloodborne --hunt-file README.md --tools hunt
```

`--hunt-file` must come first. Supply one public UTF-8 filename in the current directory, not a path. This replaces the two scripting tools with `hunt` for that session. Other tools retain their own permissions. `--tools hunt` requests only Hunt. The grant permits the full file to appear in the answer. Do not point it at private material. The tool runs search, filters, line counts and a final empty-result branch. It does not execute model code as a native binary or fall back to JavaScript.

Pi checks `dream_bgrep` and `dream_bawk` as nested calls. They run trusted binaries directly, so rules specific to `bash` or `read` do not cover them. File data travels over stdin, not through shell arguments. Configure policy for the nested names before broader use. Hunt rejects links, non-text input, files and outputs over 64 KiB, and plans over 32 calls. Use a trusted workspace and binary directory.

If `edit` is enabled separately, its existing host checks still control writes. For the selected file, trusted Blood assembles up to 32 replacements and the host checks the result against the normalized preview before rereading the file. Hunt cannot call `edit`. See the [runtime notes](artifacts/DREAM.md) for limitations.

## Build and verify without a Pi profile

Use Bash, Node 26, npm, Python 3 and a Rust 2024 toolchain with Cargo, rustfmt, Clippy and a system linker. The launcher uses `compiler/target/release/bloodc` from this checkout. The five external tools `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` must be in `~/.local/bin` or a trusted absolute directory named by `BLOODBORNE_BIN_DIR`.

From the checkout root, build the workspaces in order. If `packages/ai/src/providers/data` is missing, run `npm run hydrate:model-data` after installing dependencies, or supply the matching Pi 1.9.1 provider data for an offline build.

```sh
npm ci --ignore-scripts
test -f packages/ai/src/providers/data/.manifest.json || npm run hydrate:model-data
npm run build:bloodborne
npm run verify:bloodborne
```

The verifier creates a temporary Pi profile, loads the [checkout wrappers](packages/coding-agent/examples/extensions/blood-tools.ts) and runs an in-memory session without a model request. It checks all five commands and counts Bash starts. A missing downstream capability must stop the entire pipeline before the first tool call. A blocked Bash request must start no shell and reach no later tool.

To use the wrappers interactively on a fresh profile, run `./bloodborne -e ./packages/coding-agent/examples/extensions/blood-tools.ts`. Do not load them alongside another extension that already registers the same tools.

## Local profile smoke test

If your profile already supplies the wrappers, run `BLOODBORNE_BLOODC="$PWD/compiler/target/release/bloodc" node scripts/verify-blood.mjs --profile` to check the local skills, themes and tool integration instead of the isolated setup.

Run `./bloodborne --help` from the checkout. To make the command available from other directories, run `ln -s "$PWD/bloodborne" "$HOME/.local/bin/bloodborne"` once.

## Compare Blood with Pi Code Mode

After the build, run `node scripts/benchmark-blood.mjs` from the checkout. It uses the local profile and an in-memory session without contacting a model. Each task gets one warmup per variant and 12 timed runs in rotating order. The script checks the answers and nested calls, and requires identical shell commands for Blood and Code Mode. The separate **JS inline** rows let Code Mode skip a subprocess by doing the final operation in JavaScript.

The [local results](artifacts/verify/blood-benchmark.log) measure tool execution, not a full agent turn. Token counts use Pi's estimate of the tool call and visible result, including the Code Mode header. They exclude the system prompt, tool definitions and model reasoning. Passing checks show that the supplied programs work, not how often a model writes the right program.
