# Bloodborne in Blood

A native port of [Pi](https://pi.dev) v1.9.1 ([`earendil-works/pi`](https://github.com/earendil-works/pi)) written in the [Blood](https://blood-lang.org/) programming language ([`anomalyco/blood`](https://github.com/anomalyco/blood), toolchain v0.0.19). It builds to one standalone executable with no Node at run time. Upstream Pi's TypeScript remains the reference implementation. Paths here that start with `packages/`, `coding-agent/` or `apps/` are in [Pi v1.9.1](https://github.com/earendil-works/pi/tree/v1.9.1); `compiler/` and `blood-*.ts` are the earlier fork, at tag [`v0.2.0`](https://github.com/sxnzs/bloodborne/tree/v0.2.0).

## Packages

| Package | Holds | Ported from |
| --- | --- | --- |
| `wire` | Shared types and the service contracts between packages. No I/O. | `packages/ai/src/types.ts`, `packages/agent/src/types.ts` |
| `oauth` | Shared OAuth helpers: PKCE, device code, callback validation, redirect handling | `packages/ai/src/auth/oauth` |
| `ai` | HTTP transport, SSE, provider adapters, model catalog, credentials, retry, and the `webfetch` and `websearch` tools | `packages/ai/src` |
| `mcp` | MCP client (stdio and Streamable HTTP), config loader, exposure rules, `tool_search`, resources, `wire.Toolbox` layer | `packages/mcp/src`, `packages/coding-agent/src/extensions/mcp` |
| `tools` | `read`, `write`, `edit`, `bash`, the five Blood CLI tools, Scout, and the opt-in Hunt Mode VM tool | `packages/coding-agent/src/core/tools`, `src/extensions/codemode/blood-*.ts` |
| `agent` | Agent loop, turn policy, sessions, compaction, settings, prompts, skills, and the `task` and todo tools | `packages/agent/src`, `packages/coding-agent/src/core` |
| `vm` | The bounded VM behind Hunt Mode (`--tools +blood`): lexer, checker, bytecode, interpreter | `compiler/src` |
| `front` | Terminal UI and the print, JSON and RPC modes | `packages/tui/src`, `packages/coding-agent/src/modes` |
| `catalog` | The build step that packs the model data into `ai/models/catalog_data.blood` | `packages/ai/scripts` |
| `app` | `main`: argument parsing and wiring | `packages/coding-agent/src/main.ts`, `src/cli` |

Dependencies go one way. `wire` and `vm` depend on no other package here. `oauth`, `agent` and `front` use only `wire`; `tools` uses `wire` and `vm`; `ai` uses `wire` and `oauth`; `mcp` uses `wire` and `ai`, for its HTTP transport; `catalog` uses `ai`. `front/harness` drives `front` in a terminal, for tests. `app` joins the rest. `wire` defines what they exchange:

- `ai` implements `wire.Provider`. `tools` implements `wire.Toolbox`.
- `agent` needs both. It reads `wire.Command` from one channel and writes `wire.Event` to another.
- `front` sends commands and draws events. It never calls a provider or a tool.

## Layout

The folders follow Pi, so a file here is found where its TypeScript counterpart is. A folder inside a package is only a place: its files keep the package's namespace, and moving one between folders changes no code. Tests sit beside the file they test.

| To change | Look in | Pi's counterpart |
| --- | --- | --- |
| One provider's requests or stream | `ai/api/<provider>` | `packages/ai/src/api` |
| Credentials, `auth.json` | `ai/auth` | `packages/ai/src/auth` |
| A provider's sign-in | `ai/auth/oauth` | `packages/ai/src/auth/oauth` |
| The model list, `models.json`, `--model` | `ai/models` | `packages/ai/src/models.ts`, `coding-agent/src/core/model-*.ts` |
| How requests travel: `curl`, native TLS, SSE | `ai/transport` | none |
| `webfetch`, `websearch` | `ai/tools` | none |
| The agent loop and turn policy | `agent/loop` | `packages/agent/src` |
| The engine around the loop: commands, queues, retry, recovery | `agent/harness` | `coding-agent/src/core/agent-session*.ts`, `packages/durable/src/harness` |
| Session files, forks, the tree | `agent/session` | `coding-agent/src/core/session-manager.ts`, `packages/durable/src/session` |
| Compaction and what the model sees | `agent/compaction` | `coding-agent/src/core/compaction` |
| Settings and project trust | `agent/settings` | `coding-agent/src/core/settings-*.ts`, `trust-manager.ts` |
| The system prompt, skills, templates, instruction files | `agent/resources` | `coding-agent/src/core/resource-loader.ts`, `skills.ts` |
| `/export` and `/share` | `agent/export_html` | `coding-agent/src/core/export-html` |
| Plan mode, `task`, the todo tools | `agent/tools` | none |
| `read`, `write`, `edit`, `bash` | `tools` | `coding-agent/src/core/tools` |
| The Blood CLI tools, Scout, Hunt Mode | `tools/cli` | `coding-agent/src/extensions/codemode` |
| `claude`, `codex` and the other hand-off tools | `tools/hand_off` | none |
| MCP servers, their transports and sign-in | `mcp`, `mcp/transports`, `mcp/oauth` | `packages/mcp/src` |
| `tool_search` | `mcp/tool_search` | `coding-agent/src/extensions/tool-search` |
| The interactive screen, its parts and themes | `front/modes/interactive`, `components`, `theme` | `coding-agent/src/modes/interactive` |
| Print, JSON and RPC modes | `front/modes/print`, `front/modes/rpc` | `coding-agent/src/modes` |
| Drawing: styled text, keys, pictures, markdown | `front/tui` | `packages/tui/src` |
| Command line options and subcommands | `app/cli` | `coding-agent/src/cli` |
| `serve`, `attach` and the web page | `app/server` | none |

The fakes the agent's tests share are in `agent/testing`, as `packages/durable/src/testing` has them.

## Decisions

- **Session files stay compatible.** The port reads and appends the version 3 JSONL in `packages/coding-agent/docs/session-format.md`. Entries it does not understand are kept byte for byte.
- **The profile is shared.** Settings, credentials, skills, prompt templates and sessions come from `~/.pi/agent`, or the directory in `PI_CODING_AGENT_DIR`.
- **Everything is Blood.** No Node process, no JavaScript engine and no Rust binary. `curl` is the one outside program for network access. Tests start their local servers in Blood too.
- **`curl` carries HTTPS by default.** Blood documents its own TLS as unaudited and not for production, and these requests carry API keys. Secrets go to `curl` on stdin, never in arguments. `BLOODBORNE_TRANSPORT=native` opts in to Blood's TLS.
- **Shell commands do not get provider keys.** The `bash` tool and `!` commands run without the variables that hold a model provider's key, like `ANTHROPIC_API_KEY`, or the `serve` token. `"shellApiKeys": true` in the user-level `settings.json` passes the provider keys on, for scripts that need them; a project's file cannot set it. Hand-off agents keep theirs, because they sign in with them. AWS access keys and variables a `models.json` names itself are passed on. This stops keys from ending up in output by accident. It is not a sandbox: a command runs as you and can read `auth.json`.
- **Requests say who sent them.** The port identifies itself as `bloodborne` in `User-Agent` and in gateway attribution, and never as another product. The Codex login will reuse the public client ID of OpenAI's Codex CLI, with `bloodborne` as the originator. OpenAI could stop accepting that. GitHub Copilot OAuth is left out because it requires VS Code editor headers; use the `copilot` tool with GitHub's own `copilot` CLI instead. Anthropic subscription tokens are refused, because they need Claude Code's identity; use an API key or the `claude` tool.
- **Blood CLI tools replace `grep`, `find` and `ls`.** They run directly with an empty environment. `bawk` always gets `-safe`. Self-update, `bfd` execution, `bdu` export and `bgrep -z`, which starts decompression programs, are refused.
- **The core tools lean on them when they are installed.** `tools/native.blood` is the one place that decides. `read` lists a directory with `bfd` and, on `ENOENT`, adds the similarly named paths `bfd` found; its over-long-line note names `bawk` instead of `sed`. `edit` adds the lines `bgrep` found containing the longest line of a missing `oldText`. `bash` runs a plain `grep`/`rg`/`find`/`fd`/`ls`/`du`/`jq`/`awk` command as the Blood CLI tool with the same meaning, and leaves shell syntax, unknown flags and a non-zero exit above 1 to the shell. Without the binaries every tool keeps its own path, and `write` stays a Blood-native atomic rename.
- **Ask mode asks about everything that is not known to only read.** `--ask` or `/ask` makes edits, commands, MCP tools and hand-off agents wait for a yes, in `agent/harness/approval.blood`. "Always" covers all file edits, one exact command, or one other tool, until the program ends. A subagent's calls ask too. Typing moves the choice to No, so a message that is being written is never a yes. In print and JSON mode nobody can answer, so a piped run refuses such calls. RPC mode sends `approval_request` and takes `answer_approval` with `requestId` and `answer` (`once`, `always` or `no`); a server uses the same names. Like Plan mode this is a check at run time, not a sandbox, and `!` commands the user types do not ask.
- **Every tool states what it can do.** `wire.ToolSpec.access` has no default, and `Access.allowed_in` is the one place that says what each mode allows. Plan mode and `explore` subagents keep only tools known to change nothing. An MCP server's own `readOnlyHint` does not count, unless its entry in the user-level `mcp.json` has `"trustReadOnlyHint": true`; a project's file cannot set that. This is a check at run time, not a sandbox: `bash`, MCP servers and handed-off agents are separate programs that Blood's types do not confine.
- **No Google AI Ultra login.** Upstream Pi's OAuth client for it stays out of this directory, and Google limits that login to a list of apps this one is not on. The `antigravity` tool runs Google's own `agy` instead, unmodified and with its own sign-in, which Google allows. It never reads that sign-in.
- **No Claude plan login.** Anthropic does not let other programs use plan sign-ins. Bloodborne runs Anthropic's own `claude` instead, unmodified and with its own sign-in, and never reads that sign-in. Without an Anthropic API key, `/model` offers Claude models that `claude` talks to. Its own tools, hooks, instructions and permission settings are off for this. It offers Bloodborne's tools instead, over MCP through two named pipes in a private temporary folder, and one `claude` runs until the message is answered. So the calls run in the agent loop like those of any other model, with the same tool cards, modes and session entries (`tools/hand_off/claude_chat.blood`, `claude_bridge.blood`). What the user writes during a run reaches Claude with the next tool result. Other models can still hand Claude a whole task with the `claude` tool; there it does use its own tools and permission settings.

## What the binary needs at run time

| Needs | For | Without it |
| --- | --- | --- |
| `/usr/bin/curl` | Model requests and the web tools | Requests fail, unless `BLOODBORNE_TRANSPORT=native` |
| `bgrep`, `bfd`, `bdu`, `bjq`, `bawk` in `~/.local/bin` or `BLOODBORNE_BIN_DIR` | Search tools, Scout, and the `read`, `edit` and `bash` shortcuts | Those tools return an error; the shortcuts keep their plain behavior |
| `bash`, or the shell in the `shellPath` setting | The `bash` tool and `!` commands | The tool returns an error |
| `/bin/sh` | Settings values written as `!command` | Those values are not resolved |
| `gh` | `/share` (secret GitHub gist) | Command returns an error notice |
| `agy` on `PATH`, signed in | The `antigravity` tool | The tool is not offered |
| `claude` on `PATH`, signed in | Claude models without an API key, and the `claude` tool | Neither is offered |
| `copilot` on `PATH`, signed in | The `copilot` tool | The tool is not offered |
| `gemini` on `PATH`, signed in | The `gemini` tool | The tool is not offered |
| `codex` on `PATH`, signed in | The `codex` tool | The tool is not offered |

Build the release binary from this directory:

    blood build app --release -o out/bloodborne

Package a release archive with `SHA256SUMS` from the repository root with `scripts/build-blood-release.sh`. Run `bloodborne doctor` to check runtime dependencies without starting a session, or `bloodborne completions <bash|zsh|fish>` to print shell completions.

The model catalog is inside the binary. A folder of model data replaces it: the one in `BLOODBORNE_DATA_DIR`, else `data` beside the binary. The data folder comes from upstream Pi: its `packages/ai` generates `src/providers/data`. To update the catalog, generate it in a Pi checkout and pack it from this directory:

    blood run catalog.main -- <pi checkout>/packages/ai/src/providers/data ai/models/catalog_data.blood

It does not need Node, Rust or `bloodc`. `--tools +blood` uses the VM in this directory, not the Rust one.

## Using a subscription

Sign in with `/login` in a session, or from a shell with `bloodborne auth login <provider>`. The shell command shows a link and a code, so the browser can be on another device. `--browser` uses a link that returns to this machine, and `--api-key` reads a key from stdin. `bloodborne auth list` shows what is stored, and `bloodborne auth logout <provider>` removes it. Credentials are shared with Pi in `auth.json`.

Each provider in `/login` and `auth list` comes with a note: which plan or key it takes, what else it needs, its default model and the variable its key is read from. The notes are in `ai/auth/provider_notes.blood`; keep them to what this program does or the provider documents. Amazon Bedrock is not in the list, because it has no sign-in here: it reads `AWS_BEARER_TOKEN_BEDROCK`, or access keys from the environment or an AWS profile. AWS SSO and assumed roles do not work.

| Plan | How |
| --- | --- |
| ChatGPT | `auth login openai-codex`, or `auth login openai` (or install `codex` and run `codex login` for the `codex` CLI tool in Build mode) |
| SuperGrok, X Premium | `auth login xai` |
| Kimi Code | `auth login kimi-coding`, or its API key |
| Meta Muse | `auth login meta` |
| OpenCode Go, Z.AI, Qwen, Xiaomi | The plan's API key: `opencode-go`, `zai`, `qwen-token-plan`, `xiaomi-token-plan-*` |
| OpenCode Go in Claude Code | `bloodborne claude-go` starts the installed `claude` on this plan with the saved `opencode-go` key. Everything after it goes to `claude`, like `--model kimi-k3`. Only that run is on the plan: Claude Code's settings are not changed. |
| Google AI (Pro / Ultra) | Install `agy` (`agy login`) for `antigravity`, or `gemini` (`gemini`) for `gemini`, and ask for it in Build mode. Both are agents that take whole tasks, not models for `/model`. |
| Claude | Install `claude` and run `claude auth login`. Then pick a Claude model with `/model` or `--model anthropic/claude-opus-5-6`; it works with Bloodborne's tools. Or ask another model to hand Claude a task. With an Anthropic API key, from `ANTHROPIC_API_KEY` or saved with `/login`, Bloodborne calls the API instead. |
| GitHub Copilot | Install `copilot`, run `copilot login`, and ask for Copilot in Build mode. It is an agent that takes whole tasks, not a model for `/model`. |

## Order of work

1. **Core.** Complete. One native binary (`blood build app --release -o out/bloodborne`), `cd blood && blood test` passing for every package, and end-to-end turns verified.
2. **Parity with regular Pi**, all in Blood. Complete:
   - Providers: 9 wire APIs (`anthropic-messages`, `openai-completions`, `openai-responses`, `openai-codex-responses`, `google-generative-ai`, `google-vertex`, `azure-openai-responses`, `bedrock-converse-stream`, `mistral-conversations`), `models.json` endpoints, and logins.
   - Tools: `read`, `write`, `edit`, `bash`, the five Blood CLI tools (`bgrep`, `bfd`, `bdu`, `bjq`, `bawk -safe`), `blood_scout`, and opt-in **Hunt Mode** (the pure-Blood VM behind `--tools +blood`).
   - MCP: stdio and Streamable HTTP client, user and trusted project `mcp.json`, exposure rules, `tool_search`, MCP resources, `--no-mcp`, and `bloodborne mcp <list|add|remove>`.
   - Interface: `/tree` session tree, `/fork`, `/clone`, `/resume`, `/share` (via `gh gist`), `/trust`, `/login` (interactive prompt screen), `/logout`, `/model`, `/scoped-models`, `/thinking`, `/settings`, `/theme`, `/reload`, `/changelog`, `/bug`, keybindings, print, JSON, and full RPC mode.
   - Skills, prompt templates, compaction and recovery.
3. **Additional native features**, written in pure Blood:
   - **Plan, Ask and Build modes, and subagents:** `--plan`, `--ask`, `--agent`, `/plan`, `/ask`, `/build`, `/mode`, `Tab`, `[PLAN]` badge, RPC `set_agent_mode`, and the bounded `task` subagent tool (`explore` read-only and `general`, parallel-safe, 15-turn cap, no recursion).
   - **Session todos and web tools:** All four tools only read, so Plan mode keeps them, and `--tools` and `--exclude-tools` switch each one.
     - `todowrite` and `todoread`: the list shows above the editor, as `todos_updated` in JSON and RPC mode, and as `todos` in `get_state`. It is saved after each prompt as a `custom` session entry with `customType` `todos`, which other versions of Pi keep and skip. Subagents have no access to it.
     - `webfetch`: one http(s) page as plain text, up to 64 KiB. Redirects are reported, not followed. `websearch`: DuckDuckGo's HTML page, which sometimes answers with a bot check instead of results. `--offline` takes both away.
   - **Server, attach, doctor, and completions:**
     - `serve [--host 127.0.0.1] [--port 4096] [--token <secret>]`: serves the live engine over HTTP + SSE (`/health`, `/state`, `/events`, `/command`) with a self-contained Yharnam web UI at `/` (model/thinking selectors, context gauge, colorized edit diffs). Uses `BLOODBORNE_SERVER_TOKEN` when `--token` is omitted, enforces same-site `Host`/`Origin` checks without a token, and prints the bound URL to stdout (`--port 0` picks a free port).
     - `attach <url> [--token <secret>]`: connects interactive TUI, print, JSON, or RPC clients to a running `serve` without owning or stopping the server on local quit.
     - `doctor`: checks version, HTTPS transport, the five Blood CLI tools, shell, `gh`, agent directory, settings, available models, optional hand-off CLIs, `claude-go` readiness, and configured MCP servers without starting an engine.
     - `completions <bash|zsh|fish>`: prints a shell completion script for subcommands, flags, and enum options.

## Not ported

- TypeScript extensions, custom TypeScript tools, and legacy JavaScript Hunt/Code Mode. Extensions for the port are written in Blood.
- `apps/`, `packages/chord`, `packages/durable`, `packages/env` and `packages/evals`.
- The Rust `bloodc` native, JavaScript and table back ends. The bounded VM behind the `blood` tool is ported, in `vm`.
