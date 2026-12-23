# Bloodborne

<p align="center">
  <img alt="Bloodborne" src="art/mascot/bloodborne-banner.png" width="100%">
</p>

A monstrously fast fork of [Pi](https://pi.dev) v1.9.1, written in the [Blood](https://blood-lang.org/) programming language. On this night of the hunt, let us rewrite the web in Blood.

The native port in [`blood/`](blood/README.md) builds to a single 8.5 MB binary with no Node at run time. It passes 803 workspace tests across 11 packages plus a 14-scenario live PTY harness, and reads your existing `~/.pi/agent` profile and v3 JSONL sessions.

## Quickstart

```bash
git clone https://github.com/sxnzs/bloodborne.git
cd bloodborne/blood
blood test
blood build app --release -o out/bloodborne
./out/bloodborne doctor
./out/bloodborne
```

You need the [Blood toolchain](https://blood-lang.org/) (built with v0.0.19). At run time, the binary calls `/usr/bin/curl` for model requests and looks for `bgrep`, `bfd`, `bdu`, `bjq`, and `bawk` in `~/.local/bin` or `BLOODBORNE_BIN_DIR`. See [`blood/README.md`](blood/README.md#what-the-binary-needs-at-run-time) for details.

Inside a session, run `/login` to connect a provider. Here are a few common commands:

```bash
./out/bloodborne doctor                        # check curl, Blood tools, shell, models, claude-go, and MCP
./out/bloodborne --plan                        # read-only Plan mode
./out/bloodborne -p "Summarize this repo"      # print the reply and exit
./out/bloodborne --mode json "List the TODOs"  # one JSON event per line
./out/bloodborne mcp list                      # configured MCP servers
./out/bloodborne claude-go                     # run Claude Code on your OpenCode Go plan
./out/bloodborne completions zsh               # print bash, zsh, or fish completions
./out/bloodborne serve --token "$SECRET"       # HTTP + SSE server with Yharnam web UI
./out/bloodborne attach http://127.0.0.1:4096 --token "$SECRET"
```

## What It Includes

- **Providers:** 9 wire APIs (Anthropic Messages, OpenAI Completions, OpenAI Responses, OpenAI Codex Responses, Google Gemini, Google Vertex, Azure OpenAI Responses, Bedrock Converse, and Mistral Conversations), plus custom `models.json` endpoints.
- **HTTPS:** Calls `/usr/bin/curl` by default, passing secrets on stdin and never in argv. Blood documents its own TLS as unaudited, so native TLS stays opt-in via `BLOODBORNE_TRANSPORT=native`.
- **Tools:** Ships `read`, `write`, `edit`, and `bash`, plus the five native Blood CLI tools (`bgrep`, `bfd`, `bdu`, `bjq`, `bawk -safe`) replacing `grep`, `find`, and `ls`. When installed, `read` lists directories with `bfd` and suggests similar paths, `edit` reports `bgrep` near matches, and `bash` routes plain `grep`, `rg`, `find`, `fd`, `ls`, `du`, `jq`, and `awk` commands straight to their Blood CLI equivalents. Without them, each tool keeps its plain behavior. `blood_scout` samples definitions, references, and tests in one call, and `--tools +blood` enables **Hunt Mode**, a bounded pure-Blood VM that runs multiple tool calls in one program and returns only the result.
- **Web tools & session todos:** Includes read-only `webfetch` (one http/https page up to 64 KiB, reporting redirects rather than following them) and `websearch` (DuckDuckGo HTML, disabled with `--offline`). `todowrite` and `todoread` render as a strip above the editor and persist as Pi-compatible `custom` session entries.
- **Subscriptions:** Sign in with `/login` or `bloodborne auth login <provider>` using a ChatGPT, SuperGrok, X Premium, Kimi Code, or Meta Muse plan. Plan API keys work for OpenCode Go, Z.AI, Qwen Token Plan, and Xiaomi MiMo Token Plan, and `bloodborne claude-go` runs unmodified `claude` on your OpenCode Go plan without altering Claude Code settings. With Anthropic's `claude` installed and signed in, `/model` offers Claude models backed by your Claude plan. In Build mode, delegated tools (`claude`, `antigravity`, `copilot`, `gemini`, `codex`) hand whole tasks to those unmodified first-party CLIs using their own logins and permissions. [Which plans work](blood/README.md#using-a-subscription).
- **MCP client:** Supports stdio and Streamable HTTP servers, `tool_search`, resources, `--no-mcp`, and `bloodborne mcp <list|add|remove>`.
- **Plan and Build modes:** Plan mode restricts calls to read-only tools, while Build mode exposes every active tool. Start with `--plan` or `--agent <build|plan>`, and switch with `/plan`, `/build`, `/mode [build|plan]`, or `Tab`.
- **Subagents:** The `task` tool delegates work to a bounded subagent for up to 15 turns with no recursion. `explore` is read-only; `general` inherits the current mode's tool permissions. Both `--tools` and `--exclude-tools` apply to `task`.
- **Multi-client server, completions & diagnostics:** `bloodborne serve` exposes a live session over HTTP + SSE (`/health`, `/state`, `/events`, `/command`) with a self-contained Yharnam web UI at `/` featuring model and thinking selectors, a context gauge, and colorized edit diffs. It supports an optional bearer token (`--token` or `BLOODBORNE_SERVER_TOKEN`) and checks same-site origin and host headers when unauthenticated. `bloodborne attach <url>` connects a terminal, print, JSON, or RPC client without owning the session. `bloodborne completions <bash|zsh|fish>` prints shell completions, and `bloodborne doctor` checks runtime dependencies including `claude-go` readiness without starting an engine.
- **Interfaces & themes:** The terminal UI opens with a welcome screen for empty sessions and places prompts, panels, and the editor on soft-edged surfaces. It adds tool cards beside a rail, a full-width half-cell context bar, a working row showing elapsed time, and a 2-row status dock, reserving color for what runs, fails, or needs attention. It also supports a dynamic terminal title, live-preview and persisted `/theme`, inline argument completion for `/theme`, `/thinking`, `/mode`, `/trust`, and `/model`, and built-in `blood` (default on dark terminals), `yharnam`, `clocktower`, `hunters-dream`, `dark`, and `light` themes. Print, JSON, and RPC modes are included, along with `/tree`, `/fork`, `/clone`, `/resume`, `/settings`, `/scoped-models`, `/login`, `/logout`, `/trust`, and `/share` (secret gist via `gh`).
- **Pi compatibility:** Reads `~/.pi/agent` settings, credentials, skills, prompt templates, and v3 JSONL sessions. TypeScript extensions do not run in the native port.
- **Honest attribution:** Identifies itself as `bloodborne`, including during Codex login. It leaves out Google AI Ultra OAuth and GitHub Copilot OAuth, and refuses Anthropic subscription tokens (`sk-ant-oat*`). Those plans run through their unmodified first-party CLIs (`agy`, `gemini`, `copilot`, and `claude`).

## Cold Startup vs Stock Pi

Measured on Linux ARM64 (Apple M5, 10 cores) with `node scripts/benchmark-native-blood.mjs --runs 10 --write` against stock Pi 1.11.0 in an empty offline profile. This measures startup only, not model latency, tool speed, or long sessions. Full report in [`artifacts/verify/native-blood-benchmark.md`](artifacts/verify/native-blood-benchmark.md).

| Task | `bloodborne` median (p95) | `pi` median (p95) | Speedup |
| --- | ---: | ---: | ---: |
| `--version` | 0.61 ms (0.80 ms) | 122.26 ms (154.01 ms) | 200.4x |
| `--help` | 0.64 ms (2.08 ms) | 145.45 ms (176.75 ms) | 227.3x |
| `--list-models` | 21.90 ms (27.25 ms) | 147.29 ms (164.33 ms) | 6.7x |

Standalone release binary: `8.46 MiB` (`8,865,976` bytes; `8.20 MiB` at the time of the v0.1.0 benchmark above). Verify the port with `scripts/verify-native.sh` (type check, 803 unit tests, release build, smoke checks, and 14-scenario live PTY harness) and package a tarball with `SHA256SUMS` via `scripts/build-blood-release.sh`.

## Repository Layout

| Path | Description |
| --- | --- |
| [`blood/`](blood/README.md) | Native Blood port of Pi across 11 packages: `wire`, `oauth`, `ai`, `catalog`, `vm`, `tools`, `mcp`, `front`, `front/harness`, `agent`, and `app` |
| [`art/`](art/README.md) | Lantern Hunter mascot variants, icons, and social brand assets |
| [`site/`](site/README.md) | Static project site ready for Cloudflare Pages |
| [`compiler/`](compiler/README.md) | Experimental Rust subset compiler and VM (`bloodc`) for the earlier TypeScript fork |
| `packages/` | Upstream Pi v1.9.1 TypeScript packages and Blood fork adapters |
| `artifacts/` | Verification notes, design docs, and benchmarks from the earlier TypeScript + `bloodc` fork |
| `scripts/` | Build, verification, and benchmark scripts |

## Art & Branding

| Classic | Crimson Duotone | Alchemist | Moonlight |
| :---: | :---: | :---: | :---: |
| <img alt="Lantern Hunter classic" src="art/mascot/lantern-hunter.png" width="160"> | <img alt="Lantern Hunter crimson duotone" src="art/mascot/lantern-hunter-crimson-duotone.png" width="160"> | <img alt="Lantern Hunter alchemist" src="art/mascot/lantern-hunter-alchemist.png" width="160"> | <img alt="Lantern Hunter moonlight" src="art/mascot/lantern-hunter-moonlight.png" width="160"> |

Find monochrome variants, icon sizes, and social banners for GitHub, X, and YouTube in [`art/README.md`](art/README.md).

## Release Packaging

The native port in `blood/` includes web tools, session todos, `bloodborne serve` with its built-in web UI, `bloodborne attach`, and `bloodborne doctor`. Build a versioned tarball with `SHA256SUMS`:

```bash
scripts/build-blood-release.sh
```

Archives are written to `blood/out/release/`. That directory is gitignored.

## Experimental TypeScript + `bloodc` Fork

The repository root still keeps the earlier experiment: Pi's TypeScript harness wired to `bloodc`, a Rust subset compiler and VM. It requires Node and is separate from the native binary.

- [`BLOOD.md`](BLOOD.md): setup, `npm run build:bloodborne`, `npm run verify:bloodborne`, `./bloodborne`, and the `pi-blood` plugin for upstream Pi.
- [`compiler/README.md`](compiler/README.md): the `bloodc` compiler (`packages/agent/blood` holds the Blood programs it compiles).
- [`HANDOFF.md`](HANDOFF.md): implementation notes from the TS + `bloodc` phase.
- Benchmarks: [paired CLI pilot](artifacts/verify/agent-baseline/README.md) and [offline benchmarks](artifacts/DREAM.md). These measure the TypeScript + `bloodc` fork, not the native binary.

## Open Source, Credits & Contributing

Licensed under the [MIT License](LICENSE). You are welcome to use whatever you find. Bloodborne builds directly on:

- **[Pi](https://pi.dev)** (`v1.9.1`, `Copyright (c) 2026 Earendil Inc.`): [`github.com/earendil-works/pi`](https://github.com/earendil-works/pi). Upstream Pi's Google AI Ultra OAuth client (`PI_GOOGLE_AI_ULTRA_CLIENT`) and `.github/` workflows were removed from this fork.
- **[Blood](https://blood-lang.org/)**: Anomaly / OpenCode and the Blood language team, [`github.com/anomalyco/blood`](https://github.com/anomalyco/blood). The `bloodc` compiler in `compiler/` is an independent experimental subset compiler, not Anomaly's upstream compiler.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SECURITY.md`](SECURITY.md) for guidelines and verification commands.
