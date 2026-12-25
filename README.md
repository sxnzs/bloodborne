# Bloodborne

<p align="center">
  <img alt="Bloodborne" src="art/mascot/bloodborne-banner.png" width="100%">
</p>

Bloodborne is a terminal coding agent written in [Blood](https://blood-lang.org/), forked from [Pi](https://pi.dev) v1.9.1. It is one binary of about 9 to 10 MB and needs no Node at run time. It uses the same `~/.pi/agent` profile and sessions as Pi.

See the [changelog](CHANGELOG.md) for each release and [`blood/README.md`](blood/README.md) for all details.

## Quickstart

Download the [latest release](https://github.com/sxnzs/bloodborne/releases/latest) for Linux:

```bash
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; esac
base=https://github.com/sxnzs/bloodborne/releases/latest/download
curl -fLO "$base/bloodborne-linux-$arch.tar.gz" -fLO "$base/SHA256SUMS"
sha256sum -c --ignore-missing SHA256SUMS
tar -xzf "bloodborne-linux-$arch.tar.gz"
install -Dm755 bloodborne-*-linux-$arch/bloodborne ~/.local/bin/bloodborne
bloodborne doctor
```

`~/.local/bin` must be on your `PATH`. Bloodborne needs:

- glibc 2.36 or newer, such as Debian 12, Ubuntu 24.04 or Fedora 37
- On x64, a CPU with AVX2. On ARM64, one like Raspberry Pi 5 or AWS Graviton2, or newer
- `/usr/bin/curl` for HTTPS
- For the search tools: `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` from [Blood's apps](https://github.com/anomalyco/blood/tree/dev/apps), in `~/.local/bin` or `BLOODBORNE_BIN_DIR`

See [the full list](blood/README.md#what-the-binary-needs-at-run-time).

### Build from source

You need the [Blood toolchain](https://blood-lang.org/) v0.0.19, Clang 16 or newer, and `lld`. macOS is untested.

```bash
git clone https://github.com/sxnzs/bloodborne.git
cd bloodborne/blood
blood pkg fetch
blood test
blood build app --release -o out/bloodborne
./out/bloodborne doctor
```

## Everyday Use

Run `bloodborne` in a project, then `/login` to connect a provider.

```bash
bloodborne                               # start a session
bloodborne --continue                    # go on with the latest session here
bloodborne --plan                        # start in Plan mode
bloodborne --ask                         # start in Ask mode
bloodborne -p "Summarize this repo"      # print the reply and exit
bloodborne --mode json "List the TODOs"  # print one JSON event per line
bloodborne auth login <provider>         # sign in from the shell
bloodborne mcp list                      # connect to your MCP servers and list their tools
bloodborne serve --token "$SECRET"       # serve a session with a web page on port 4096
bloodborne attach http://127.0.0.1:4096 --token "$SECRET"
```

`bloodborne --help` lists every option, and `/hotkeys` shows the keys.

## What It Includes

- **Providers:** Nine wire APIs, from Anthropic and OpenAI to Gemini, Bedrock and Mistral, plus your own endpoints in `models.json`.
- **Subscriptions:** Sign in with ChatGPT, SuperGrok, X Premium, Kimi Code, Meta Muse or OpenRouter, or use a plan's API key. See [which plans work](blood/README.md#using-a-subscription).
- **Claude and other agents:** With Anthropic's `claude` installed and signed in, `/model` offers Claude on your plan. Any model can also hand a whole task to `claude`, `agy`, `copilot`, `gemini` or `codex`, which use their own sign-in and permissions.
- **Plan, Ask and Build modes:** Plan mode turns off `edit`, `write`, `bash`, hand-offs and, by default, MCP tools. Ask mode waits for your yes before them. `Tab` switches to Plan mode and back. Both are checks at run time, not a sandbox.
- **Tools:** `read`, `write`, `edit` and `bash`, five Blood CLI tools in place of `grep`, `find` and `ls`, and `blood_scout`, which finds where a symbol is defined, called and tested.
- **Hunt Mode:** `--tools +blood` lets the model make up to 32 tool calls in one small Blood program and read only the result.
- **Web and todos:** `webfetch` reads one page, `websearch` asks DuckDuckGo, and a todo list shows above the editor. `--offline` turns the web tools off.
- **Subagents:** `task` gives a job to a subagent with its own context, for up to 15 turns.
- **MCP:** Stdio and Streamable HTTP servers, resources and `tool_search`. `--no-mcp` skips them for one run.
- **Server:** `serve` puts a session on HTTP with a web page, and `attach` joins it from another terminal. Set a token if you serve beyond this machine: without one, anyone who can reach it can run commands.
- **Interface:** Six themes, a session tree, forks, HTML export and `/share`, plus print, JSON and RPC modes. `bloodborne completions` prints completions for bash, zsh or fish.

Unlike Pi:

- Google AI Ultra and GitHub Copilot sign-ins are left out, and Anthropic subscription tokens are refused. Those plans work through their own programs.
- HTTPS goes through `curl`, because Blood documents its own TLS as unaudited.
- TypeScript extensions do not run.

## Cold Startup vs Stock Pi

Measured with Bloodborne v0.1.0 and stock Pi 1.11.0 on Linux ARM64 (Apple M5), 10 runs, with an empty offline profile. It covers startup only, not model latency, tool speed or long sessions. See the [full report](https://github.com/sxnzs/bloodborne/blob/v0.2.0/artifacts/verify/native-blood-benchmark.md).

| Task | `bloodborne` median (p95) | `pi` median (p95) | Speedup |
| --- | ---: | ---: | ---: |
| `--version` | 0.61 ms (0.80 ms) | 122.26 ms (154.01 ms) | 200.4x |
| `--help` | 0.64 ms (2.08 ms) | 145.45 ms (176.75 ms) | 227.3x |
| `--list-models` | 21.90 ms (27.25 ms) | 147.29 ms (164.33 ms) | 6.7x |

## Repository Layout

| Path | Holds |
| --- | --- |
| [`blood/`](blood/README.md) | The program, in 11 Blood packages |
| [`art/`](art/README.md) | Lantern Hunter mascot, icons and banners |
| [`site/`](site/README.md) | The project website |
| `scripts/` | `verify-native.sh`, the check CI runs, and `build-blood-release.sh`, which packages a release |

Pi's TypeScript packages and the earlier TypeScript fork are at tag [`v0.2.0`](https://github.com/sxnzs/bloodborne/tree/v0.2.0).

## Art & Branding

| Classic | Crimson Duotone | Alchemist | Moonlight |
| :---: | :---: | :---: | :---: |
| <img alt="Lantern Hunter classic" src="art/mascot/lantern-hunter.png" width="160"> | <img alt="Lantern Hunter crimson duotone" src="art/mascot/lantern-hunter-crimson-duotone.png" width="160"> | <img alt="Lantern Hunter alchemist" src="art/mascot/lantern-hunter-alchemist.png" width="160"> | <img alt="Lantern Hunter moonlight" src="art/mascot/lantern-hunter-moonlight.png" width="160"> |

More sizes and banners are in [`art/`](art/README.md).

## Open Source, Credits & Contributing

Licensed under the [MIT License](LICENSE). Bloodborne builds on:

- **[Pi](https://github.com/earendil-works/pi)** v1.9.1, `Copyright (c) 2026 Earendil Inc.` Pi's Google AI Ultra OAuth client (`PI_GOOGLE_AI_ULTRA_CLIENT`) and `.github/` workflows were removed from this fork.
- **[Blood](https://github.com/anomalyco/blood)**, by Anomaly / OpenCode and the Blood language team.

To help, read [`CONTRIBUTING.md`](CONTRIBUTING.md). Report security problems as [`SECURITY.md`](SECURITY.md) describes.
