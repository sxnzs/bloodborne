# Bloodborne in Blood

A native port of Bloodborne to [Blood](https://blood-lang.org/) (toolchain v0.0.19). It builds one executable and needs no Node. The TypeScript packages remain the reference implementation until the port replaces them.

## Packages

| Package | Holds | Ported from |
| --- | --- | --- |
| `wire` | Shared types and the service contracts between packages. No I/O. | `packages/ai/src/types.ts`, `packages/agent/src/types.ts` |
| `ai` | HTTP transport, SSE, provider adapters, model catalog, credentials, retry | `packages/ai/src` |
| `tools` | `read`, `write`, `edit`, `bash`, the five Blood CLI tools, Scout, the opt-in Blood VM tool | `packages/coding-agent/src/core/tools`, `src/extensions/codemode/blood-*.ts` |
| `agent` | Agent loop, turn policy, sessions, compaction, settings, prompts, skills | `packages/agent/src`, `packages/coding-agent/src/core` |
| `vm` | The bounded VM behind the `blood` tool: lexer, checker, bytecode, interpreter | `compiler/src` |
| `front` | Terminal UI and the print, JSON and RPC modes | `packages/tui/src`, `packages/coding-agent/src/modes` |
| `catalog` | The build step that packs the model data into `ai/catalog_data.blood` | `packages/ai/scripts` |
| `app` | `main`: argument parsing and wiring | `packages/coding-agent/src/main.ts`, `src/cli` |

Dependencies go one way: `app` uses everything, and every other package uses only `wire`. `wire` defines what they exchange:

- `ai` implements `wire.Provider`. `tools` implements `wire.Toolbox`.
- `agent` needs both. It reads `wire.Command` from one channel and writes `wire.Event` to another.
- `front` sends commands and draws events. It never calls a provider or a tool.

## Decisions

- **Session files stay compatible.** The port reads and appends the version 3 JSONL in `packages/coding-agent/docs/session-format.md`. Entries it does not understand are kept byte for byte.
- **The profile is shared.** Settings, credentials, skills, prompt templates and sessions come from `~/.pi/agent`, or the directory in `PI_CODING_AGENT_DIR`.
- **Everything is Blood.** No Node process, no JavaScript engine and no Rust binary. `curl` is the one outside program for network access. Tests start their local servers in Blood too.
- **`curl` carries HTTPS by default.** Blood documents its own TLS as unaudited and not for production, and these requests carry API keys. Secrets go to `curl` on stdin, never in arguments. `BLOODBORNE_TRANSPORT=native` opts in to Blood's TLS.
- **Requests say who sent them.** The port identifies itself as `bloodborne` in `User-Agent` and in gateway attribution, and never as another product. The Codex login will reuse the public client ID of OpenAI's Codex CLI, with `bloodborne` as the originator. OpenAI could stop accepting that. GitHub Copilot is left out, because it only answers editors. Anthropic subscription tokens are refused, because they need Claude Code's identity; use an API key.
- **Blood CLI tools replace `grep`, `find` and `ls`.** They run directly with an empty environment. `bawk` always gets `-safe`. Self-update, `bfd` execution and `bdu` export are refused.
- **No Google AI Ultra login.** Upstream Pi's OAuth client for it stays out of this directory.

## What the binary needs at run time

| Needs | For | Without it |
| --- | --- | --- |
| `/usr/bin/curl` | Model requests | Requests fail, unless `BLOODBORNE_TRANSPORT=native` |
| `bgrep`, `bfd`, `bdu`, `bjq`, `bawk` in `~/.local/bin` or `BLOODBORNE_BIN_DIR` | Search tools and Scout | Those tools return an error |
| `bash`, or the shell in the `shellPath` setting | The `bash` tool and `!` commands | The tool returns an error |
| `/bin/sh` | Settings values written as `!command` | Those values are not resolved |

The model catalog is inside the binary. A folder of model data replaces it: the one in `BLOODBORNE_DATA_DIR`, else `data` beside the binary. After the model data changes, pack it again from this directory:

    blood run catalog.main -- ../packages/ai/src/providers/data ai/catalog_data.blood

It does not need Node, Rust or `bloodc`. `--tools +blood` uses the VM in this directory, not the Rust one.

## Order of work

1. **Core.** One native binary, `cd blood && blood test` passing for every package, and a whole turn working end to end. Nothing below starts before this.
2. **Parity with regular Pi**, all in Blood:
   - Providers: every catalog provider and `models.json` endpoint that speaks Anthropic Messages, OpenAI Completions, OpenAI Responses or Google Gemini. Then `openai-codex-responses`, `azure-openai-responses`, `google-vertex`, `bedrock-converse-stream` and `mistral-conversations`, with their logins.
   - Tools: the bounded VM behind `--tools +blood`.
   - MCP.
   - Interface: session tree, fork and resume, model and thinking pickers, settings screens, themes, keybindings, print, JSON and RPC modes.
   - Skills, prompt templates, compaction and recovery.
3. **OpenCode features** that Pi does not have, once parity works end to end.

## Not ported

- TypeScript extensions, custom TypeScript tools and Code Mode's JavaScript. Extensions for the port are written in Blood.
- `apps/`, `packages/chord`, `packages/durable`, `packages/env` and `packages/evals`.
- The Rust `bloodc` native, JavaScript and table back ends. The bounded VM behind the `blood` tool is ported, in `vm`.
