# Bloodborne in Blood

This is the port of [Pi](https://pi.dev) v1.9.1 to [Blood](https://github.com/anomalyco/blood). It builds to one binary that needs no Node, Rust or `bloodc` at run time.

Pi's TypeScript is the reference. Paths here that start with `packages/`, `coding-agent/` or `apps/` are in [Pi v1.9.1](https://github.com/earendil-works/pi/tree/v1.9.1). `compiler/` and `blood-*.ts` are in the earlier fork, at tag [`v0.2.0`](https://github.com/sxnzs/bloodborne/tree/v0.2.0).

## Build and Run

You need the Blood toolchain v0.0.19, Clang 16 or newer, and `lld`. Run these in this directory. `blood pkg fetch` is needed once on a new machine.

```bash
blood pkg fetch
blood check
blood test
blood build app --release -o out/bloodborne
./out/bloodborne doctor
```

From the repository root, `scripts/verify-native.sh` runs the full check that CI runs, and `scripts/build-blood-release.sh` packages an archive with `SHA256SUMS` in `blood/out/release/`. Published archives come from the CI workflow on Ubuntu 24.04, so they run on older systems than an archive built on a rolling distribution.

The model catalog is in the binary. A folder of model data replaces it: the one in `BLOODBORNE_DATA_DIR`, or a `data` folder beside the binary that contains `.manifest.json`. The data comes from Pi, whose `packages/ai` generates `src/providers/data`. To rebuild the catalog in the binary:

```bash
blood run catalog.main -- <pi checkout>/packages/ai/src/providers/data ai/models/catalog_data.blood
```

## What the binary needs at run time

| Needs | For | Without it |
| --- | --- | --- |
| `/usr/bin/curl` | Model requests and web tools | Requests fail unless `BLOODBORNE_TRANSPORT=native` is set |
| `bgrep`, `bfd`, `bdu`, `bjq`, `bawk` from [Blood's apps](https://github.com/anomalyco/blood/tree/dev/apps), in `~/.local/bin` or `BLOODBORNE_BIN_DIR` | Search tools, `blood_scout`, and the `read`, `edit` and `bash` shortcuts | Those tools return an error; `read`, `edit` and `bash` work without the shortcuts |
| `bash`, or the shell in the `shellPath` setting | The `bash` tool and `!` commands | `/bin/sh` runs them. A `shellPath` that does not exist is an error |
| `/bin/sh` | `!command` values in `models.json`, `auth.json` and `mcp.json`, and Claude chats | Those values are not resolved, and Claude chats fail |
| `blood` | Declarations and callers in `blood_scout` | It says so and uses `bgrep` and `bfd` |
| `gh`, signed in | `/share` (secret GitHub gist) | The command shows an error |
| `wl-paste`, `xclip` or `xsel` | `Ctrl+V` (`xsel` has no images) | Only the terminal's own paste works |
| `trash` | Deleting a session | The session is deleted for good |
| `agy` on `PATH`, signed in | The `antigravity` tool | Tool is not offered |
| `claude` on `PATH`, signed in | Claude models without an API key, and the `claude` tool | Neither is offered |
| `copilot` on `PATH`, signed in | The `copilot` tool | Tool is not offered |
| `gemini` on `PATH`, signed in | The `gemini` tool | Tool is not offered |
| `codex` on `PATH`, signed in | The `codex` tool | Tool is not offered |

## Using a subscription

Use `/login` in a session, or `bloodborne auth login <provider>` in a shell. The shell command shows a link and a code where the provider allows it, so the browser can be on another device. Otherwise it shows a link that comes back to this machine.

- `--browser` always uses the link that comes back to this machine.
- `--api-key` reads a key from stdin.
- `bloodborne auth list` shows every provider, what it takes and whether a credential is stored.
- `bloodborne auth logout <provider>` removes a credential.

Credentials are shared with Pi in `auth.json`. The notes about each provider are in `ai/auth/provider_notes.blood`. Keep them to what this program does or the provider documents.

Amazon Bedrock is not in the list, because it has no sign-in here. It reads `AWS_BEARER_TOKEN_BEDROCK`, or access keys from the environment or an AWS profile. AWS SSO and assumed roles do not work.

| Plan | How |
| --- | --- |
| ChatGPT | `auth login openai-codex` or `auth login openai`. Or install `codex`, run `codex login` and ask for Codex in Build mode |
| SuperGrok, X Premium | `auth login xai` |
| Kimi Code | `auth login kimi-coding`, or its API key |
| Meta Muse | `auth login meta` |
| OpenRouter | `auth login openrouter`, or its API key. Signing in creates a lasting key: `/logout` forgets it here, and you delete it at OpenRouter. |
| OpenCode Go, Z.AI, Qwen, Xiaomi | Save the plan's API key under `opencode-go`, `zai`, `zai-coding-cn`, `qwen-token-plan*`, or `xiaomi-token-plan-*` |
| OpenCode Go in Claude Code | `bloodborne claude-go` runs your installed `claude` using your saved `opencode-go` key. Everything after it goes to `claude`, like `--model kimi-k3`. Claude Code's settings are not changed. |
| Google AI (Pro / Ultra) | Install `agy` and run `agy login`, or install `gemini` and run it to sign in. Then ask for Antigravity or Gemini in Build mode. Both take whole tasks and are not in `/model`. |
| Claude | Install `claude` and run `claude auth login`. Pick a Claude model with `/model` or `--model anthropic/claude-opus-5-6`, or ask another model to hand Claude a task. With an Anthropic API key, from `ANTHROPIC_API_KEY` or `/login`, Bloodborne calls the API instead. |
| GitHub Copilot | Install `copilot`, run `copilot login`, and ask for Copilot in Build mode. It takes whole tasks and is not in `/model`. |

## Packages

| Package | Holds | Ported from |
| --- | --- | --- |
| `wire` | Shared types and service contracts between packages. No I/O. | `packages/ai/src/types.ts`, `packages/agent/src/types.ts` |
| `oauth` | Shared OAuth helpers: PKCE, device code, callback validation, redirect handling | `packages/ai/src/auth/oauth` |
| `ai` | HTTP transport, SSE, provider adapters, model catalog, credentials, retry, `webfetch`, `websearch` | `packages/ai/src` |
| `mcp` | MCP client (stdio and Streamable HTTP), config loader, exposure rules, `tool_search`, resources, `wire.Toolbox` layer | `packages/mcp/src`, `packages/coding-agent/src/extensions/mcp` |
| `tools` | `read`, `write`, `edit`, `bash`, five Blood CLI tools, `blood_scout`, Hunt Mode VM tool | `packages/coding-agent/src/core/tools`, `src/extensions/codemode/blood-*.ts` |
| `agent` | Agent loop, turn policy, sessions, compaction, settings, prompts, skills, `task`, `todowrite`, `todoread` | `packages/agent/src`, `packages/coding-agent/src/core` |
| `vm` | Bounded VM for Hunt Mode (`--tools +blood`): lexer, checker, bytecode, interpreter | `compiler/src` |
| `front` | Terminal UI plus print, JSON, and RPC modes | `packages/tui/src`, `packages/coding-agent/src/modes` |
| `catalog` | Build tool that packs model data into `ai/models/catalog_data.blood` | `packages/ai/scripts` |
| `app` | `main`: CLI parsing, server, attach, and wiring | `packages/coding-agent/src/main.ts`, `src/cli` |

Dependencies go one way. `wire` and `vm` depend on no other package here. `oauth`, `agent` and `front` use only `wire`. `tools` uses `wire` and `vm`, `ai` uses `wire` and `oauth`, `mcp` uses `wire` and `ai` (for HTTP), and `catalog` uses `ai`. `front/harness` drives `front` in a terminal, for tests. `app` joins the rest.

`wire` defines what the others exchange. `ai` implements `wire.Provider` and `tools` implements `wire.Toolbox`. `agent` uses both, reads `wire.Command` from one channel and writes `wire.Event` to another. `front` sends commands and draws events. It never calls a provider or a tool.

## Layout

The folders follow Pi, so you find a file where its TypeScript counterpart is. A folder inside a package is only a place and keeps the package's namespace. Tests sit beside the file they test, as `*_tests.blood`.

| To change | Look in | Pi's counterpart |
| --- | --- | --- |
| One provider's requests or stream | `ai/api/<provider>` | `packages/ai/src/api` |
| Credentials, `auth.json` | `ai/auth` | `packages/ai/src/auth` |
| A provider's sign-in | `ai/auth/oauth` | `packages/ai/src/auth/oauth` |
| Model list, `models.json`, `--model` | `ai/models` | `packages/ai/src/models.ts`, `coding-agent/src/core/model-*.ts` |
| Transport (`curl`, native TLS, SSE) | `ai/transport` | none |
| `webfetch`, `websearch` | `ai/tools` | none |
| Agent loop and turn policy | `agent/loop` | `packages/agent/src` |
| Engine around the loop (commands, queues, retry, recovery) | `agent/harness` | `coding-agent/src/core/agent-session*.ts`, `packages/durable/src/harness` |
| Session files, forks, tree | `agent/session` | `coding-agent/src/core/session-manager.ts`, `packages/durable/src/session` |
| Compaction and context selection | `agent/compaction` | `coding-agent/src/core/compaction` |
| Settings and project trust | `agent/settings` | `coding-agent/src/core/settings-*.ts`, `trust-manager.ts` |
| System prompt, skills, templates, context files | `agent/resources` | `coding-agent/src/core/resource-loader.ts`, `skills.ts` |
| `/export` and `/share` | `agent/export_html` | `coding-agent/src/core/export-html` |
| Plan/Ask gating, `task`, todo tools | `agent/tools` | none |
| `read`, `write`, `edit`, `bash` | `tools` | `coding-agent/src/core/tools` |
| Blood CLI tools, `blood_scout`, Hunt Mode | `tools/cli` | `coding-agent/src/extensions/codemode` |
| `claude`, `codex`, and other hand-off tools | `tools/hand_off` | none |
| MCP servers, transports, and sign-in | `mcp`, `mcp/transports`, `mcp/oauth` | `packages/mcp/src` |
| `tool_search` | `mcp/tool_search` | `coding-agent/src/extensions/tool-search` |
| Interactive screen, widgets, and themes | `front/modes/interactive`, `front/modes/interactive/components`, `front/modes/interactive/theme` | `coding-agent/src/modes/interactive` |
| Print, JSON, and RPC modes | `front/modes/print`, `front/modes/rpc` | `coding-agent/src/modes` |
| Drawing: styled text, keys, images, markdown | `front/tui` | `packages/tui/src` |
| CLI options and subcommands | `app/cli` | `coding-agent/src/cli` |
| `serve`, `attach`, and the web UI | `app/server` | none |

The fakes that `agent` tests share are in `agent/testing`.

## Decisions

- **Session files stay compatible.** Bloodborne reads and appends Pi's version 3 JSONL (`packages/coding-agent/docs/session-format.md`). It keeps entries it does not understand byte for byte.
- **The profile is shared.** Settings, credentials, skills, prompt templates and sessions come from `~/.pi/agent`, or the folder in `PI_CODING_AGENT_DIR`.
- **Everything is Blood.** There is no Node process, JavaScript engine or Rust binary. Tests start their local servers in Blood too.
- **`curl` carries HTTPS by default.** Blood documents its own TLS as unaudited and not for production, and these requests carry API keys. Secrets go to `/usr/bin/curl` on stdin, never in arguments. `BLOODBORNE_TRANSPORT=native` opts in to Blood's TLS.
- **Shell commands do not get provider keys.** `bash` and `!` commands run without variables such as `ANTHROPIC_API_KEY`, and without `BLOODBORNE_SERVER_TOKEN`.
  - `"shellApiKeys": true` in your user-level `settings.json` passes the provider keys on. A project cannot set it.
  - Hand-off agents keep the keys, because they sign in with them. AWS access keys and variables that `models.json` names are passed on.
  - This stops keys from ending up in output by accident. It is not a sandbox: a command runs as you and can read `auth.json`.
- **Requests say who sent them.** `User-Agent` and gateway attribution say `bloodborne`, never another product.
  - The Codex sign-in uses the public client ID of OpenAI's Codex CLI, with `bloodborne` as the originator. OpenAI could stop accepting that.
  - GitHub Copilot sign-in is left out, because it needs VS Code's headers. Use the `copilot` tool instead.
  - Anthropic subscription tokens (`sk-ant-oat*`) are refused. Use an API key or Anthropic's `claude`.
- **Blood CLI tools replace `grep`, `find` and `ls`.** `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` start directly, without a shell and with an empty environment.
- **The core tools use them when they are installed.** `tools/native.blood` decides, and without them each tool keeps its own way.
  - `read` lists a folder with `bfd` and suggests similar paths when a file is missing.
  - `edit` shows the lines `bgrep` finds for the longest line of a missing `oldText`.
  - `bash` runs a plain `grep`, `rg`, `find`, `fd`, `ls`, `du`, `jq` or `awk` command as the matching tool. Shell syntax, flags it does not know and exit codes above 1 go to the shell.
- **`blood_scout` asks the compiler.** In a Blood workspace it runs `blood map --sig --json` and `blood show --callers --json`, without provider secrets in their environment. If that fails, it says why and uses `bgrep` and `bfd`.
- **Hunt Mode programs reach the machine through tools.** `vm` declares `caps: []`, and `scripts/verify-native.sh` checks that it does not use `std.sys` or `std.os`. `HostGate` in `tools/cli/blood_tool.blood` checks every call: the tool must be in `allow` and active, with at most 32 calls and 64 KiB for arguments and replies.
- **Ask mode waits for a yes.** `--ask` or `/ask` holds back edits, commands, MCP calls and hand-offs, also those of subagents (`agent/harness/approval.blood`).
  - "Always" covers all file edits, one exact command, or one other tool, until the program ends.
  - Typing moves the choice to No, so a message you are writing is never a yes.
  - Print and JSON modes refuse such calls, because nobody can answer.
  - RPC mode and `serve` send `approval_request` and take `answer_approval` with `requestId` and `answer` (`once`, `always` or `no`).
  - `!` commands that you type do not ask.
- **Every tool states what it can do.** `wire.ToolSpec.access` has no default, and `Access.allowed_in` says what each mode allows. Plan mode and `explore` subagents turn off `edit`, `write`, `bash`, MCP tools and hand-offs.
  - A server's own `readOnlyHint` does not count, unless your user-level `mcp.json` has `"trustReadOnlyHint": true` for it. A project cannot set that.
  - Plan and Ask mode are checks at run time, not a sandbox. `bash`, MCP servers and hand-off agents are separate programs that Blood's types do not confine.
- **No Google AI Ultra sign-in.** Pi's OAuth client for it stays out of this repository, and Google limits that sign-in to approved apps. The `antigravity` tool runs Google's own `agy`, unmodified and with its own sign-in, which Bloodborne never reads.
- **No Claude plan sign-in.** Anthropic does not let other programs use it. Bloodborne runs Anthropic's own `claude`, unmodified and with its own sign-in, which it never reads.
  - Without an Anthropic API key, `/model` offers Claude models through `claude`. Claude Code's own tools, hooks, instructions and permission settings are off there.
  - Claude gets Bloodborne's tools over MCP, through two named pipes in a private temporary folder. Its calls run in the agent loop like those of any other model (`tools/hand_off/claude_chat.blood`, `claude_bridge.blood`).
  - What you write during a run reaches Claude with the next tool result.
  - This relies on undocumented details of Claude Code, so an update of `claude` can break it.
  - Other models can hand Claude a whole task with the `claude` tool. There it uses its own tools and permission settings.

## Features in the Port

- **Providers:** `anthropic-messages`, `openai-completions`, `openai-responses`, `openai-codex-responses`, `google-generative-ai`, `google-vertex`, `azure-openai-responses`, `bedrock-converse-stream` and `mistral-conversations`, plus your own endpoints in `models.json`.
- **MCP:** Stdio and Streamable HTTP servers from your `mcp.json` and a trusted project's, exposure rules, resources and `tool_search`. `bloodborne mcp <list|add|remove>` manages them, and `--no-mcp` skips them.
- **Commands:** `/tree`, `/fork`, `/clone`, `/resume`, `/compact`, `/export`, `/share`, `/trust`, `/login`, `/logout`, `/model`, `/scoped-models`, `/thinking`, `/settings`, `/theme`, `/reload`, `/changelog` and `/bug`. `/hotkeys` shows the keys, which `keybindings.json` can change.
- **Themes:** `blood` (default on dark terminals), `light` (default on light ones), `yharnam`, `clocktower`, `hunters-dream` and `dark`.
- **Modes:** Start with `--plan`, `--ask` or `--agent <build|ask|plan>`. Switch with `/plan`, `/ask`, `/build`, `/mode` or `Tab`, or over RPC with `set_agent_mode`. The line below the editor shows `Plan`, `Ask` or `Build`.
- **Subagents:** `task` starts an `explore` subagent, which has Plan mode's tools, or a `general` one, which has the current mode. Each gets up to 15 turns, can run beside others and cannot start its own. `--tools` and `--exclude-tools` apply to `task` too.
- **Web tools:** `webfetch` reads one http or https page as plain text, up to 64 KiB of text and a 2 MiB download. It reports redirects and does not follow them. `websearch` reads DuckDuckGo's HTML page, which sometimes answers with a bot check. `--offline` turns both off.
- **Todos:** `todowrite` and `todoread` keep a list above the editor. JSON and RPC modes send `todos_updated`, and `get_state` has `todos`. The list is saved as a `custom` session entry with `customType` `todos`. Subagents have no access to it.
- **`serve [--host 127.0.0.1] [--port 4096] [--token <secret>]`:** Serves the session over HTTP and SSE (`/health`, `/state`, `/events`, `/command`), with a web page at `/`.
  - The token can also come from `BLOODBORNE_SERVER_TOKEN`. Without one, the server only answers to localhost and IP addresses and refuses requests from other websites. Anyone who can reach it can run commands, so set a token if you change `--host`.
  - `--port 0` picks a free port. The address is printed to stdout.
  - A client is cut off once 16 MiB wait for it.
- **`attach <url> [--token <secret>]`:** Connects the terminal interface, or print, JSON or RPC mode, to a running `serve`. Quitting it does not stop the server.
- **`doctor`:** Checks the transport, the Blood CLI tools, the shell, `gh`, settings, models, hand-off agents, `claude-go` and MCP servers.
- **`completions <bash|zsh|fish>`:** Prints a shell completion script.

## Not ported

- TypeScript extensions, custom TypeScript tools, and the JavaScript Hunt and Code Mode. Extensions are named at startup and not loaded.
- `apps/`, `packages/chord`, `packages/durable`, `packages/env` and `packages/evals`.
- The Rust `bloodc` native, JavaScript and table back ends. Only the bounded VM behind the `blood` tool is ported, in `vm/`.
