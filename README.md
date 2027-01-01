# Bloodborne

<p align="center">
  <img alt="Bloodborne" src="art/mascot/bloodborne-banner.png" width="100%">
</p>

Bloodborne is an independent, MIT-licensed terminal coding agent written in [Blood](https://blood-lang.org/), ported from [Pi](https://pi.dev) v1.9.1 (not affiliated with or endorsed by Earendil Inc. or Google). It ships as a single 9.1 MB native binary with zero Node runtime and uses `~/.pi/agent` (or `PI_CODING_AGENT_DIR`) for shared profile and session compatibility.

<p align="center">
  <img alt="Bloodborne real CLI output and cold startup benchmark against stock Pi" src="art/demo/bloodborne-terminal.png" width="100%">
</p>

## Cold Startup & Memory vs Stock Pi

Measured with Bloodborne `0.5.0` (`HEAD bc1b0663a`, `9.1 MB` / `9,486,024` bytes, zero Node runtime) against stock Pi `1.12.0` on Linux ARM64 (Apple M5), 15 runs each, empty offline profile, with true child peak RSS measured via `wait4`. This measures cold startup only, not model latency, tool speed, or long sessions.

| Task | `bloodborne` median (p95) | `bloodborne` peak RAM | `pi` median (p95) | `pi` peak RAM | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| `--version` | 0.20 ms (0.25 ms) | 3.0 MB | 114.87 ms (140.49 ms) | 111.1 MB | **574x faster, 37x less RAM** |
| `--help` | 0.50 ms (0.65 ms) | 3.5 MB | 126.64 ms (141.34 ms) | 117.1 MB | **253x faster, 33x less RAM** |
| `--list-models` | 5.27 ms (8.15 ms) | 12.0 MB | 126.23 ms (144.64 ms) | 117.4 MB | **24.0x faster, 9.8x less RAM** |

See the [changelog](CHANGELOG.md) for release notes, the earlier [v0.2.0 report](https://github.com/sxnzs/bloodborne/blob/v0.2.0/artifacts/verify/native-blood-benchmark.md), and [`blood/README.md`](blood/README.md) for implementation details.

## Quickstart

Install the [latest release](https://github.com/sxnzs/bloodborne/releases/latest) and verify its SHA-256 checksum with [`scripts/install.sh`](scripts/install.sh):

```bash
curl -fsSL https://raw.githubusercontent.com/sxnzs/bloodborne/main/scripts/install.sh | bash
bloodborne doctor
```

Pass `--dry-run` to preview the resolved platform and URLs, `--version <tag>` to pin a release, or set `BLOODBORNE_INSTALL_DIR` to change the destination (default: `~/.local/bin`, which must be on your `PATH`). Prebuilt Linux (`x64`, `arm64`) and macOS (`arm64`) archives are published on releases.

<details>
<summary>Manual download and checksum verification (Linux)</summary>

```bash
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64 | arm64) arch=arm64 ;; esac
base=https://github.com/sxnzs/bloodborne/releases/latest/download
curl -fLO "$base/bloodborne-linux-$arch.tar.gz" -fLO "$base/SHA256SUMS"
sha256sum -c --ignore-missing SHA256SUMS
tar -xzf "bloodborne-linux-$arch.tar.gz"
mkdir -p ~/.local/bin
install -m 755 bloodborne-*-linux-$arch/bloodborne ~/.local/bin/bloodborne
bloodborne doctor
```

</details>

Runtime requirements summary:

- glibc 2.36 or newer on Linux (Debian 12, Ubuntu 24.04, Fedora 37 or newer), with AVX2 on x64 or ARMv8.2+ (Raspberry Pi 5, AWS Graviton2, or newer) on ARM64
- `/usr/bin/curl` for HTTPS (see `BLOODBORNE_TRANSPORT=native` in [`blood/README.md`](blood/README.md#what-the-binary-needs-at-run-time))
- Optional search tools: `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` from [Blood's apps](https://github.com/anomalyco/blood/tree/dev/apps), in `~/.local/bin` or `BLOODBORNE_BIN_DIR`
- Optional desktop tools on Hyprland: `hyprctl`, with `grim` or `wtype`

See [the full runtime requirements table](blood/README.md#what-the-binary-needs-at-run-time).

### Build from source

You need the [Blood toolchain](https://blood-lang.org/) v0.0.24, Clang 16 or newer, and `lld`. Prebuilt Linux (`x64`, `arm64`) and macOS (`arm64`) archives are published on releases, or you can build from source:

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
bloodborne poe desktop status           # check local screen helpers, no capture
bloodborne poe desktop                  # ask Poe about one visible Hyprland window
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

- **Providers:** Ten wire APIs, from Anthropic and OpenAI to Gemini, Bedrock and Mistral, plus your own endpoints in `models.json`.
- **Subscriptions:** Sign in with ChatGPT, SuperGrok, X Premium, Kimi Code, Meta Muse or OpenRouter, or use a plan's API key. [Google AI Ultra](blood/README.md#google-ai-ultra) requires a Google-approved Desktop OAuth client for Bloodborne ([Unpaid Services terms](https://ai.google.dev/gemini-api/terms#unpaid-services) apply). See [which plans work](blood/README.md#using-a-subscription).
- **Claude, Antigravity and ACP agents:** With Anthropic's `claude` or Google's `agy` installed and signed in, `/model` offers Claude or Antigravity (Google AI Pro/Ultra) on your plan, and `acp.agents` adds custom ACP agents (`acp/<id>`). Any model can also hand a whole task to `claude`, `agy`, `copilot`, `gemini` or `codex`, which use their own sign-in and permissions (note: `agy`'s own `"toolPermission": "always-proceed"` can bypass Plan and Ask mode; see [Decisions](blood/README.md#decisions)).
- **Plan, Ask and Build modes:** Plan mode turns off `edit`, `write`, `bash`, hand-offs and, by default, MCP tools. Ask mode waits for your yes before them. `Tab` switches to Plan mode and back. Both are checks at run time, not a sandbox.
- **Tools:** `read`, `write`, `edit` and `bash`, five Blood CLI tools in place of `grep`, `find` and `ls`, and `blood_scout`, which finds where a symbol is defined, called and tested.
- **Hunt Mode:** `--tools +blood` lets the model make up to 32 tool calls in one small Blood program and read only the result.
- **Poe desktop:** `bloodborne poe desktop` starts an attended, observe-only session for one tile. `--control` adds per-action pointer and keyboard requests. No Deskpilot daemon or MCP setup. See [Poe desktop](blood/README.md#poe-desktop) for access limits.
- **Desktop tools:** `--tools +screenshot,+keyboard` lets the model ask to see the focused monitor on Hyprland and to type into a window there. Both ask you every time, in Build mode too.
- **Web and todos:** `webfetch` reads one page, `websearch` asks DuckDuckGo, and a todo list shows above the editor. `--offline` turns the web tools off.
- **Subagents:** `task` gives a job to a subagent with its own context, for up to 15 turns.
- **MCP:** Stdio and Streamable HTTP servers, resources and `tool_search`. `--no-mcp` skips them for one run.
- **Server:** `serve` puts a session on HTTP with a web page, and `attach` joins it from another terminal. Set a token if you serve beyond this machine: without one, anyone who can reach it can run commands.
- **Interface:** Six themes, a session tree, forks, HTML export and `/share`, plus print, JSON and RPC modes. `bloodborne completions` prints completions for bash, zsh or fish.

Unlike Pi:

- No Google AI Ultra client credentials are bundled and foreign grants in the shared `auth.json` are ignored; without a Google-approved client for Bloodborne, use `agy` (`antigravity/<model>`) or a Gemini API key (`google/<model>`). GitHub Copilot sign-in is left out and Anthropic subscription tokens are refused.
- HTTP `User-Agent` and gateway attribution always identify `bloodborne`, never `pi`.
- HTTPS goes through `curl`, because Blood documents its own TLS as unaudited.
- TypeScript extensions do not run.

## Repository Layout

| Path | Holds |
| --- | --- |
| [`blood/`](blood/README.md) | The program, in 11 Blood packages |
| [`art/`](art/README.md) | Lantern Hunter mascot, icons, banners, and `art/demo/` terminal preview |
| [`site/`](site/README.md) | The project website |
| `scripts/` | `install.sh` (release installer), `verify-native.sh` (CI check), and `build-blood-release.sh` (release packaging) |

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
