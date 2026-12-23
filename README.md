# Bloodborne

<p align="center">
  <img alt="Bloodborne" src="art/mascot/bloodborne-banner.png" width="100%">
</p>

Bloodborne is an MIT-licensed fork of [Pi](https://pi.dev) v1.9.1, ported to 100% native [Blood](https://blood-lang.org/). The port in [`blood/`](blood/README.md) builds to one standalone 8.5 MB release binary, requires no Node at run time, passes 803 workspace tests across 11 packages plus a 14-scenario live PTY harness, and reads the same `~/.pi/agent` profile and v3 JSONL sessions as Pi.

## Quickstart

```bash
git clone https://github.com/sxnzs/bloodborne.git
cd bloodborne/blood
blood test
blood build app --release -o out/bloodborne
./out/bloodborne doctor
./out/bloodborne
```

Requires the [Blood toolchain](https://blood-lang.org/) (built with v0.0.19). At run time the binary calls `/usr/bin/curl` for model requests and looks for `bgrep`, `bfd`, `bdu`, `bjq`, and `bawk` in `~/.local/bin` or `BLOODBORNE_BIN_DIR`. See [`blood/README.md`](blood/README.md#what-the-binary-needs-at-run-time) for details.

Inside a session, `/login` connects a provider. Common invocations:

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

- **Providers:** 9 wire APIs (Anthropic Messages, OpenAI Completions, OpenAI Responses, OpenAI Codex Responses, Google Gemini, Google Vertex, Azure OpenAI Responses, Bedrock Converse, Mistral Conversations), plus `models.json` endpoints.
- **HTTPS:** `/usr/bin/curl` by default, with secrets on stdin and never in argv. Blood documents its own TLS as unaudited, so native TLS is opt-in via `BLOODBORNE_TRANSPORT=native`.
- **Tools:** `read`, `write`, `edit`, and `bash`, plus the five native Blood CLI tools (`bgrep`, `bfd`, `bdu`, `bjq`, `bawk -safe`) replacing `grep`, `find`, and `ls`. When those binaries are installed, `read` lists directories with `bfd` and suggests similar paths, `edit` reports `bgrep` near matches, and `bash` runs a plain `grep`/`rg`/`find`/`fd`/`ls`/`du`/`jq`/`awk` command as its Blood CLI tool instead of the shell; without them each tool keeps its plain behavior. `blood_scout` samples definitions, references, and tests in one call. `--tools +blood` enables **Hunt Mode**, a bounded pure-Blood VM that runs multiple tool calls in one program and returns only the result.
- **Web tools & session todos:** read-only `webfetch` (one http/https page up to 64 KiB, redirects reported rather than followed) and `websearch` (DuckDuckGo HTML; disabled with `--offline`), plus `todowrite`/`todoread` rendered as a strip above the editor and persisted as Pi-compatible `custom` session entries.
- **Subscriptions:** `/login` or `bloodborne auth login <provider>` signs in with a ChatGPT, SuperGrok or X Premium, Kimi Code, or Meta Muse plan. Plan API keys work for OpenCode Go, Z.AI, Qwen Token Plan, and Xiaomi MiMo Token Plan, and `bloodborne claude-go` runs unmodified `claude` on your OpenCode Go plan without altering Claude Code settings. With Anthropic's `claude` installed and signed in, `/model` offers Claude models that run through it on your Claude plan. Delegated CLI tools (`claude`, `antigravity`, `copilot`, `gemini`, `codex`) hand whole tasks to those unmodified first-party CLIs when installed and signed in (Build mode only; each uses its own login and permission settings). [Which plans work](blood/README.md#using-a-subscription).
- **MCP client:** stdio and Streamable HTTP servers, `tool_search`, resources, `--no-mcp`, and `bloodborne mcp <list|add|remove>`.
- **Plan and Build modes:** Plan mode restricts calls to read-only tools; Build mode exposes all active tools. Start with `--plan` or `--agent <build|plan>`, and switch with `/plan`, `/build`, `/mode [build|plan]`, or `Tab`.
- **Subagents:** the `task` tool delegates work to a bounded subagent (up to 15 turns, no recursion). `explore` is read-only; `general` inherits the current mode's tool permissions. `--tools` and `--exclude-tools` apply to `task`.
- **Multi-client server, completions & diagnostics:** `bloodborne serve` exposes a live session over HTTP + SSE (`/health`, `/state`, `/events`, `/command`) with a self-contained Yharnam web UI at `/` (model/thinking selectors, context gauge, colorized edit diffs), optional bearer token (`--token` or `BLOODBORNE_SERVER_TOKEN`), and same-site origin/host checks when unauthenticated. `bloodborne attach <url>` connects a terminal, print, JSON, or RPC client without owning the session. `bloodborne completions <bash|zsh|fish>` prints shell completions, and `bloodborne doctor` checks runtime dependencies including `claude-go` readiness without starting an engine.
- **Interfaces & themes:** gothic Yharnam Broadsheet terminal UI (1-row masthead, left-railed prompts & formatted tool cards, elevated editor with full-width half-cell context bar, 2-row status dock, color kept for what runs, fails or needs attention, dynamic terminal title, live-preview & persisted `/theme`, inline argument completion for `/theme`/`/thinking`/`/mode`/`/trust`/`/model`, and built-in `yharnam`, `clocktower`, `hunters-dream`, `dark`, and `light` themes), plus print, JSON, and RPC modes, `/tree`, `/fork`, `/clone`, `/resume`, `/settings`, `/scoped-models`, `/login`, `/logout`, `/trust`, and `/share` (secret gist via `gh`).
- **Pi compatibility:** reads `~/.pi/agent` settings, credentials, skills, prompt templates, and v3 JSONL sessions. TypeScript extensions do not run in the native port.
- **Honest attribution:** identifies itself as `bloodborne` (including Codex login). Leaves out Google AI Ultra OAuth and GitHub Copilot OAuth, and refuses Anthropic subscription tokens (`sk-ant-oat*`); those plans work through their unmodified first-party CLIs (`agy`/`gemini`, `copilot`, `claude`).

## Cold Startup vs Stock Pi

Measured on Linux ARM64 (Apple M5, 10 cores) with `node scripts/benchmark-native-blood.mjs --runs 10 --write` against stock Pi 1.11.0 in an empty offline profile. Startup only — not model latency, tool speed, or long sessions. Full report in [`artifacts/verify/native-blood-benchmark.md`](artifacts/verify/native-blood-benchmark.md).

| Task | `bloodborne` median (p95) | `pi` median (p95) | Speedup |
| --- | ---: | ---: | ---: |
| `--version` | 0.61 ms (0.80 ms) | 122.26 ms (154.01 ms) | 200.4x |
| `--help` | 0.64 ms (2.08 ms) | 145.45 ms (176.75 ms) | 227.3x |
| `--list-models` | 21.90 ms (27.25 ms) | 147.29 ms (164.33 ms) | 6.7x |

Standalone release binary: `8.46 MiB` (`8,865,976` bytes; `8.20 MiB` at the time of the v0.1.0 benchmark above). Verify the port with `scripts/verify-native.sh` (type check, 803 unit tests, release build, smoke checks, and 14-scenario live PTY harness) and package a tarball with `SHA256SUMS` via `scripts/build-blood-release.sh`.

## Repository Layout

| Path | Description |
| --- | --- |
| [`blood/`](blood/README.md) | 100% native Blood port of Pi (11 packages: `wire`, `oauth`, `ai`, `catalog`, `vm`, `tools`, `mcp`, `front`, `front/harness`, `agent`, `app`) |
| [`art/`](art/README.md) | Lantern Hunter mascot variants, icons, and GitHub/X/YouTube brand assets |
| [`site/`](site/README.md) | Static project site ready for Cloudflare Pages |
| [`compiler/`](compiler/README.md) | Experimental Rust subset compiler and VM (`bloodc`) for the earlier TypeScript fork |
| `packages/` | Upstream Pi v1.9.1 TypeScript monorepo packages and Blood fork adapters |
| `artifacts/` | Verification notes, design docs, and benchmarks for the earlier TypeScript + `bloodc` fork |
| `scripts/` | Build, verification, and benchmark scripts for the repository |

## Art & Branding

| Classic | Crimson Duotone | Alchemist | Moonlight |
| :---: | :---: | :---: | :---: |
| <img alt="Lantern Hunter classic" src="art/mascot/lantern-hunter.png" width="160"> | <img alt="Lantern Hunter crimson duotone" src="art/mascot/lantern-hunter-crimson-duotone.png" width="160"> | <img alt="Lantern Hunter alchemist" src="art/mascot/lantern-hunter-alchemist.png" width="160"> | <img alt="Lantern Hunter moonlight" src="art/mascot/lantern-hunter-moonlight.png" width="160"> |

Browse monochrome variants, icon sizes, and social/brand banners (GitHub, X, YouTube) in [`art/README.md`](art/README.md).

## Release Packaging

Stage 3B (`webfetch`, `websearch`, session todo list) and Stage 3C (`bloodborne serve`, built-in web UI, `bloodborne attach`, and `bloodborne doctor`) are implemented in `blood/`. Build a versioned tarball with `SHA256SUMS`:

```bash
scripts/build-blood-release.sh
```

Archives are written to `blood/out/release/` (`blood/out/` is gitignored).

## Experimental TypeScript + `bloodc` Fork

The repository root still contains the earlier experiment: Pi's TypeScript harness wired to `bloodc`, a Rust subset compiler and VM. It requires Node and is separate from the native binary.

- [`BLOOD.md`](BLOOD.md): setup, `npm run build:bloodborne`, `npm run verify:bloodborne`, `./bloodborne`, and the `pi-blood` plugin for upstream Pi.
- [`compiler/README.md`](compiler/README.md): the `bloodc` compiler (`packages/agent/blood` holds the Blood programs it compiles).
- [`HANDOFF.md`](HANDOFF.md): implementation notes from the TS + `bloodc` phase.
- Benchmarks: [paired CLI pilot](artifacts/verify/agent-baseline/README.md) and [offline benchmarks](artifacts/DREAM.md). These measure the TypeScript + `bloodc` fork, not the native binary.

## Open Source, Credits & Contributing

Licensed under the [MIT License](LICENSE). Bloodborne builds directly on:

- **[Pi](https://pi.dev)** (`v1.9.1`, `Copyright (c) 2026 Earendil Inc.`) — [`github.com/earendil-works/pi`](https://github.com/earendil-works/pi). Upstream Pi's Google AI Ultra OAuth client (`PI_GOOGLE_AI_ULTRA_CLIENT`) and `.github/` workflows were removed from this fork.
- **[Blood](https://blood-lang.org/)** — Anomaly / OpenCode and the Blood language team — [`github.com/anomalyco/blood`](https://github.com/anomalyco/blood). The `bloodc` compiler in `compiler/` is an independent experimental subset compiler, not Anomaly's upstream compiler.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SECURITY.md`](SECURITY.md) for guidelines and verification commands.
