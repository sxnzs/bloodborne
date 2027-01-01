# Bloodborne in Blood

This is the port of [Pi](https://pi.dev) v1.9.1 to [Blood](https://github.com/anomalyco/blood). It builds to one binary that needs no Node, Rust or `bloodc` at run time.

Pi's TypeScript is the reference. Paths here that start with `packages/`, `coding-agent/` or `apps/` are in [Pi v1.9.1](https://github.com/earendil-works/pi/tree/v1.9.1). `compiler/` and `blood-*.ts` are in the earlier fork, at tag [`v0.2.0`](https://github.com/sxnzs/bloodborne/tree/v0.2.0).

## Build and Run

You need the Blood toolchain v0.0.24, Clang 16 or newer, and `lld`. Run these in this directory. `blood pkg fetch` is needed once on a new machine.

```bash
blood pkg fetch
blood check
blood test
blood build app --release -o out/bloodborne
./out/bloodborne doctor
```

From the repository root, `scripts/verify-native.sh` runs the full check that CI runs, and `scripts/build-blood-release.sh` packages an archive with `SHA256SUMS` in `blood/out/release/`. Published archives come from the CI workflow on Ubuntu 24.04, so they run on older systems than an archive built on a rolling distribution.

The model catalog is in the binary. A folder of model data replaces it: the one in `BLOODBORNE_DATA_DIR`, or a `data` folder beside the binary that contains `.manifest.json`. The data comes from Pi, whose `packages/ai` generates `src/providers/data`. The models an installed `agy` offers are read from its Agent Client Protocol session catalog and cached in `antigravity-models.json` for 6 hours (`BLOODBORNE_REFRESH_MODELS=1` bypasses the cache), with a built-in fallback list when it cannot answer. To rebuild the catalog in the binary:

```bash
blood run catalog.main -- <pi checkout>/packages/ai/src/providers/data ai/models/catalog_data.blood
```

## What the binary needs at run time

| Needs | For | Without it |
| --- | --- | --- |
| `/usr/bin/curl` | Model requests and web tools | Requests fail unless `BLOODBORNE_TRANSPORT=native` is set |
| `bgrep`, `bfd`, `bdu`, `bjq`, `bawk` from [Blood's apps](https://github.com/anomalyco/blood/tree/dev/apps), in `~/.local/bin` or `BLOODBORNE_BIN_DIR` | Search tools, `blood_scout`, and the `read`, `edit` and `bash` shortcuts | Those tools return an error; `read`, `edit` and `bash` work without the shortcuts |
| `bbat`, `bhead`, `btail`, `bwc`, `bcut`, `buniq`, `btac`, `bsha1sum`, `bsha256sum`, `bsha384sum`, `bsha512sum`, `bcksum`, `bbase64`, `bbasename`, `bdirname`, `brealpath`, `breadlink`, `bstat`, `bls`, `bsed` from [blood-bank](https://github.com/arxhr007/blood-bank), in `$XDG_DATA_HOME/blood-bank/bin`, default `~/.local/share/blood-bank/bin` | `bash` shortcuts for plain reads such as `cat`, `head`, `wc` and `stat` | Those commands stay with the shell |
| `bash`, or the shell in the `shellPath` setting | The `bash` tool and `!` commands | `/bin/sh` runs them. A `shellPath` that does not exist is an error |
| `/bin/sh` | `!command` values in `models.json`, `auth.json` and `mcp.json`, and Claude chats | Those values are not resolved, and Claude chats fail |
| `blood` | Declarations and callers in `blood_scout` | It says so and uses `bgrep` and `bfd` |
| `gh`, signed in | `/share` (secret GitHub gist) | The command shows an error |
| Hyprland's `hyprctl`, with `grim` or `wtype` | The `screenshot` and `keyboard` tools, if they are turned on | The tool returns an error |
| `wl-paste`, `xclip` or `xsel` | `Ctrl+V` (`xsel` has no images) | Only the terminal's own paste works |
| `trash` | Deleting a session | The session is deleted for good |
| `agy` on `PATH`, signed in | The `antigravity` tool and Antigravity models in `/model` | Neither is offered |
| `claude` on `PATH`, signed in | Claude models without an API key, and the `claude` tool | Neither is offered |
| `copilot` on `PATH`, signed in | The `copilot` tool | Tool is not offered |
| `gemini` on `PATH`, signed in | The `gemini` tool | Tool is not offered |
| `codex` on `PATH`, signed in | The `codex` tool | Tool is not offered |

## Poe

`bloodborne poe run` watches reminders and one local JSONL event source without calling a model. `bloodborne poe --help` lists the commands; while `run` holds the state, type `remind`, `source add`, `decide` and `snooze` commands at its input. State is private (folders `0700`, files `0600`) in the folder named by `--state-dir`, else `BLOODBORNE_POE_STATE_DIR`, else `$XDG_STATE_HOME/bloodborne/poe/<profile>`.

## Poe desktop

Run `bloodborne poe desktop status` to check for `hyprctl`, `grim` and optional `wtype` without asking the compositor for any content. Use a local terminal on Hyprland with Lua dispatchers. Tile it next to a disposable editor on the same monitor and workspace.

1. Run `bloodborne poe desktop` to observe, or `bloodborne poe desktop --control` to also allow requests to move, click, press a key combination or type. Neither needs a Deskpilot server, MCP, a background service or a persisted approval.
2. Give an exact image-capable `provider/id` from `bloodborne --list-models`, or pass it with `--model`. Only Bloodborne's native providers are available. This uses your configured account and may incur charges.
3. Type `list` to show the local window picker. Choose the other window and give a short goal, such as “What heading do you see?” Keep the terminal focused while answering. The model cannot switch targets.
4. Inspect each request and type its displayed code to allow it once. Press Enter instead to decline and stop, or Ctrl+C to exit. The session has a five-minute limit including setup, and at most 12 model turns. There is no remote approval, “always” or unattended mode.

Only the selected **screen rectangle** is captured, not a private window surface. Overlays or notifications can appear in a crop. Never select secrets, a terminal that can approve actions, a login or a security prompt. The goal, approved pictures and action results go to the selected provider. The newest picture stays in memory and may be sent on subsequent turns until replaced. There is no session file or export; the terminal scrollback and provider may retain information. This is not a sandbox.

Input requires a fresh picture from a previous turn, used once within a minute. Coordinates are relative to the picture. The host checks the lock, active workspace, window identity, visibility, geometry, focus and layers around operations. Input briefly moves focus. If something changes, inspect the result locally before starting again: a dispatched action cannot be undone, and Hyprland cannot guarantee where every key goes. Pressing keys uses Hyprland directly; literal text requires `wtype` and is limited to one short line. Project tools, shell, hand-offs, MCP, scheduled jobs and normal `serve` sessions do not receive this toolbox.

## Using a subscription

Use `/login` in a session, or `bloodborne auth login <provider>` in a shell. The shell command shows a link and a code where the provider allows it, so the browser can be on another device. Otherwise it shows a link that comes back to this machine.

- `--browser` always uses the link that comes back to this machine.
- `--api-key` reads a key from stdin.
- `bloodborne auth list` shows every provider, what it takes and whether a credential is stored.
- `bloodborne auth logout <provider>` removes a stored credential locally (and for `google-ai-ultra`, sends a best-effort revocation request for Bloodborne's own client).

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
| Google AI Ultra (direct) | [Configure an approved client](#google-ai-ultra), then `auth login google-ai-ultra`. No `agy` needed. |
| Google AI (Pro / Ultra) | Install `agy` and run `agy login`. Its subscription models appear in `/model` as `antigravity/<model>` and run with Bloodborne's tools; `/model` from `gemini` is not offered. Or ask for Antigravity or Gemini in Build mode; those take whole tasks. |
| Claude | Install `claude` and run `claude auth login`. Pick a Claude model with `/model` or `--model anthropic/claude-opus-5-6`, or ask another model to hand Claude a task. With an Anthropic API key, from `ANTHROPIC_API_KEY` or `/login`, Bloodborne calls the API instead. |
| GitHub Copilot | Install `copilot`, run `copilot login`, and ask for Copilot in Build mode. It takes whole tasks and is not in `/model`. |

### Google AI Ultra

Google approves Desktop app clients separately for AI Ultra ([pilot overview](https://ai.dev/connect)). A plan alone, a Gemini API key or an ordinary Google OAuth client is not enough. Bloodborne does not ship client credentials or reuse another app's grant—any foreign `google-ai-ultra` entry in the shared `auth.json` whose `clientId` does not match `BLOODBORNE_ULTRA_CLIENT_ID` is ignored. Forks and other distributions must register their own Google-approved client.

If you have a client approved for Bloodborne, set `BLOODBORNE_ULTRA_CLIENT_ID` and `BLOODBORNE_ULTRA_CLIENT_SECRET` in Bloodborne's process environment for both login and automatic refresh. Then run:

```bash
bloodborne auth login google-ai-ultra
bloodborne --model google-ai-ultra/gemini-4-hydrogen
```

Or use `/login` and `/model`. Sign in uses OAuth 2.0 loopback (`http://127.0.0.1:<port>/oauth2callback`) with PKCE (`S256`) and P-256 ES256 DPoP proofs against `https://accounts.google.com/o/oauth2/v2/auth` and `https://oauth2.googleapis.com/token` (scopes: `openid email profile https://www.googleapis.com/auth/generative-language.peruserquota`), sending stateless (`store: false`) model requests to `https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota`. If the browser is on another machine, paste the complete redirect URL into Bloodborne. Google requires reconnecting every 7 days. [Google's Unpaid Services terms](https://ai.google.dev/gemini-api/terms#unpaid-services) apply: Google may log and review prompts and responses; do not use for confidential code (use a Gemini API key for Paid Services terms).

The `google-ai-ultra` entry in the shared `auth.json` holds the tokens, client ID and private DPoP key (mode `0600`), never the client secret. Signing in replaces any previous entry for this provider, including Pi's; use a separate `PI_CODING_AGENT_DIR` to keep both sign-ins. To sign out, run `/logout google-ai-ultra` or `bloodborne auth logout google-ai-ultra` (removes local credentials and sends a best-effort revocation request to `https://oauth2.googleapis.com/revoke` when the grant belongs to Bloodborne's configured client ID). To disconnect everywhere from your Google Account, remove the app at [myaccount.google.com/connections](https://myaccount.google.com/connections). Without an approved client, use `agy login` (`antigravity/<model>`) or a Gemini API key (`google/<model>`) instead.

## Packages

| Package | Holds | Ported from |
| --- | --- | --- |
| `wire` | Shared types and service contracts between packages. No I/O. | `packages/ai/src/types.ts`, `packages/agent/src/types.ts` |
| `oauth` | Shared OAuth helpers: PKCE, device code, callback validation, redirect handling | `packages/ai/src/auth/oauth` |
| `ai` | HTTP transport, SSE, provider adapters, model catalog, credentials, retry, `webfetch`, `websearch` | `packages/ai/src` |
| `mcp` | MCP client (stdio and Streamable HTTP), config loader, exposure rules, `tool_search`, resources, `wire.Toolbox` layer | `packages/mcp/src`, `packages/coding-agent/src/extensions/mcp` |
| `tools` | `read`, `write`, `edit`, `bash`, five Blood CLI tools, `blood_scout`, Hunt Mode VM tool, and the opt-in `screenshot` and `keyboard` tools | `packages/coding-agent/src/core/tools`, `src/extensions/codemode/blood-*.ts` |
| `agent` | Agent loop, turn policy, sessions, compaction, settings, prompts, skills, `task`, `todowrite`, `todoread` | `packages/agent/src`, `packages/coding-agent/src/core` |
| `vm` | Bounded VM for Hunt Mode (`--tools +blood`): lexer, checker, bytecode, interpreter | `compiler/src` |
| `front` | Terminal UI plus print, JSON, and RPC modes | `packages/tui/src`, `packages/coding-agent/src/modes` |
| `front/harness` | Pseudo-terminal and screen test harness for `front` | none |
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
| `screenshot`, `keyboard` | `tools/desktop` | none |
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
- **Shell commands do not get provider keys.** `bash` and `!` commands run without variables such as `ANTHROPIC_API_KEY`, `BLOODBORNE_ULTRA_CLIENT_SECRET` and `BLOODBORNE_SERVER_TOKEN`.
  - `"shellApiKeys": true` in your user-level `settings.json` passes the provider API keys on, while still hiding `BLOODBORNE_SERVER_TOKEN` and `BLOODBORNE_ULTRA_CLIENT_SECRET`. A project cannot set it.
  - Hand-off agents keep the provider keys, because they sign in with them, while still hiding `BLOODBORNE_SERVER_TOKEN` and `BLOODBORNE_ULTRA_CLIENT_SECRET`. AWS access keys and variables that `models.json` names are passed on.
  - This stops keys from ending up in output by accident. It is not a sandbox: a command runs as you and can read `auth.json`.
- **Requests say who sent them.** `User-Agent` and gateway attribution say `bloodborne`, never another product (including `x-goog-api-client: bloodborne/<version>` on `google` and `google-vertex`).
  - The Codex sign-in uses the public client ID of OpenAI's Codex CLI, with `bloodborne` as the originator. OpenAI could stop accepting that.
  - Google AI Ultra never reuses another app's OAuth client ID or grant.
  - GitHub Copilot sign-in is left out, because it needs VS Code's headers. Use the `copilot` tool instead.
  - Anthropic subscription tokens (`sk-ant-oat*`) are refused. Use an API key or Anthropic's `claude`.
- **Blood CLI tools replace `grep`, `find` and `ls`.** `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` start directly, without a shell and with an empty environment.
- **The core tools use them when they are installed.** `tools/native.blood` decides, and without them each tool keeps its own way.
  - `read` lists a folder with `bfd` and suggests similar paths when a file is missing.
  - `edit` shows the lines `bgrep` finds for the longest line of a missing `oldText`.
  - `bash` runs a plain `grep`, `rg`, `find`, `fd`, `ls`, `du`, `jq` or `awk` command as the matching tool, and plain reads such as `cat`, `head`, `wc` or `stat` as the matching [blood-bank](https://github.com/arxhr007/blood-bank) tool. Shell syntax, flags it does not know, truncated output and exit codes above 1 go to the shell, and so does exit code 1 of a blood-bank tool. Commands that change files always stay with the shell. `ls -l` through blood-bank orders names by bytes, not by locale, and does not mark ACLs.
- **`blood_scout` asks the compiler.** In a Blood workspace it runs `blood map --sig --json` and `blood show --callers --json`, without provider secrets in their environment. If that fails, it says why and uses `bgrep` and `bfd`.
- **Hunt Mode programs reach the machine through tools.** `vm` declares `caps: []`, and `scripts/verify-native.sh` checks that it does not use `std.sys` or `std.os`. `HostGate` in `tools/cli/blood_tool.blood` checks every call: the tool must be in `allow` and active, with at most 32 calls and 64 KiB for arguments and replies.
- **Ask mode waits for a yes.** `--ask` or `/ask` holds back edits, commands, MCP calls and hand-offs, also those of subagents (`agent/harness/approval.blood`).
  - Until the program ends, "Always" covers all file edits, one exact command (or a safe prefix for tests, checks or read-only Git commands), or one other tool.
  - Typing moves the choice to No, so a message you are writing is never a yes.
  - Print and JSON modes refuse such calls, because nobody can answer.
  - RPC mode and `serve` send `approval_request` and take `answer_approval` with `requestId` and `answer` (`once`, `always` or `no`).
  - `!` commands that you type do not ask.
- **A screenshot is asked for every time.** `--tools +screenshot`, or `"defaultTools": ["+screenshot"]` in `settings.json`, turns on a tool that takes one picture of the focused monitor on Hyprland. It only looks. `Access.Screen` waits for a yes in Build mode too, the answer "always" does not exist for it, and Plan mode and `explore` subagents do not have it. The tool itself refuses a call that carries no yes, so a new way to call tools cannot skip the question. In print and JSON mode nobody can answer, so no picture is taken. The picture and the names of the windows on it go to the current model's provider, again with each request until the next screenshot or a change of provider. A program that drives this one over RPC, and web pages that are open at that moment, get it too; who connects later does not. A request over 8 MB, which one resized picture is not, passes through a private file in `/tmp`, which is removed afterwards but stays behind after a crash. The session file, exports and forks get a line in their place, so a resumed session no longer has them; what the model writes about the screen is kept like any answer. Claude models that run through `claude` cannot use it, because `claude` keeps its own copy of the conversation.
- **The question is about these two tools, not the desktop.** In Build mode `bash` runs without asking, and a command can take a picture or type as well. Use Ask mode if that matters.
- **Typing is asked for every time too.** `--tools +screenshot,+keyboard` adds a tool that types text into one window, or presses one key combination there. The question shows the window's app and title and the exact text, with Enter and Tab marked, and characters that cannot be seen are refused, as is a yes to a question that did not fit on the screen. The tool finds the window by the id a screenshot gave, refuses if its app or title changed or another window has the same, never types into the window the user answered in, and gives the focus back. Before every 16 characters it checks that the screen is not locked, that the window has the focus and that no menu or prompt has opened, so when one of these changes, what was already on its way still arrives, up to that many. This is no guarantee: Hyprland does not say what has the keyboard, so a menu that was already open and takes it later can get everything, and what the user types meanwhile mixes in. It refuses without a keyboard connected, because keys then reach the wrong window. Combinations with the logo key are not offered, but others may still set off a shortcut of Hyprland's own. The session file keeps the text and the window's title. It needs a Hyprland whose `hyprctl dispatch` takes Lua; it was tried with 0.57.2.
- **Every tool states what it can do.** `wire.ToolSpec.access` has no default, and `Access.allowed_in` says what each mode allows. Plan mode and `explore` subagents turn off `edit`, `write`, `bash`, MCP tools and hand-offs.
  - A server's own `readOnlyHint` does not count, unless your user-level `mcp.json` has `"trustReadOnlyHint": true` for it. A project cannot set that.
  - Plan and Ask mode are checks at run time, not a sandbox. `bash`, MCP servers and hand-off agents are separate programs that Blood's types do not confine.
- **Google AI Ultra.** Direct sign-in requires a Google-approved client for Bloodborne and falls under [Google's Unpaid Services terms](https://ai.google.dev/gemini-api/terms#unpaid-services). HTTPS still runs through `/usr/bin/curl` by default; only the local P-256 ES256 DPoP proof signature uses a helper from Blood's `tls` package (with private key buffers zeroed after use). Model requests send `store: false` and carry a bearer token only to Google's Interactions endpoint. `models.json` cannot override this provider.
- **Antigravity.** The `antigravity` tool and provider run Google's own `agy`, unmodified and with its own sign-in, which Bloodborne never reads. The provider speaks ACP to `agy acp` and offers the session's tools over MCP; `agy`'s own permission settings still apply to its own tools (`acp.autoApproveTools` applies only to `acp.agents`, not `agy acp`).
  - **`agy` can go around Plan and Ask mode.** With `"toolPermission": "always-proceed"` in `agy`'s own settings, it edits files and runs commands with its own tools without asking, in every mode. Where it does ask, Bloodborne refuses.
- **ACP agents bring their own tools.** Agents under `acp.agents` in `settings.json` (`command`, `args`, `env`) appear in `/model` as `acp/<id>`. When one asks to use a tool that is not Bloodborne's, the answer is no. `"acp": {"autoApproveTools": true}` in your user-level settings makes it yes, in Plan and Ask mode too. A project cannot set that. Whether an agent asks at all is up to the agent.
- **No Claude plan sign-in.** Anthropic does not let other programs use it. Bloodborne runs Anthropic's own `claude`, unmodified and with its own sign-in, which it never reads.
  - Without an Anthropic API key, `/model` offers Claude models through `claude`. Claude Code's own tools, hooks, instructions and permission settings are off there.
  - Claude gets Bloodborne's tools over MCP, through two named pipes in a private temporary folder. Its calls run in the agent loop like those of any other model (`tools/hand_off/claude_chat.blood`, `claude_bridge.blood`).
  - What you write during a run reaches Claude with the next tool result.
  - This relies on undocumented details of Claude Code, so an update of `claude` can break it.
  - Other models can hand Claude a whole task with the `claude` tool. There it uses its own tools and permission settings.

## Features in the Port

- **Providers:** `anthropic-messages`, `openai-completions`, `openai-responses`, `openai-codex-responses`, `google-generative-ai`, `google-interactions`, `google-vertex`, `azure-openai-responses`, `bedrock-converse-stream` and `mistral-conversations`, plus your own endpoints in `models.json`.
- **MCP:** Stdio and Streamable HTTP servers from your `mcp.json` and a trusted project's, exposure rules, resources and `tool_search`. `bloodborne mcp <list|add|remove>` manages them, and `--no-mcp` skips them.
- **Commands:** `/tree`, `/fork`, `/clone`, `/resume`, `/compact`, `/export`, `/share`, `/trust`, `/login`, `/logout`, `/model`, `/scoped-models`, `/thinking`, `/settings`, `/theme`, `/reload`, `/changelog` and `/bug`. `/hotkeys` shows the keys, which `keybindings.json` can change.
- **Themes:** `blood` (default on dark terminals), `light` (default on light ones), `yharnam`, `clocktower`, `hunters-dream` and `dark`.
- **Fullscreen:** The default. The session is a centered column of at most 120 cells, under a title that stays at the top. `"tuiMode": "regular"` in `settings.json`, or `/settings`, keeps the session in the terminal's own scrollback, at its full width.
- **Text selection:** In fullscreen, drag with the left mouse button, double-click a word or triple-click a row. Releasing the button copies the selection through OSC 52 if your terminal allows it. To copy only on `Ctrl+C` or `Ctrl+X`, turn off **Copy on select (fullscreen)** in `/settings` (`"fullscreenCopyOnSelect": false`). `Esc` clears a selection. Regular mode uses the terminal's own selection.
- **Modes:** Start with `--plan`, `--ask` or `--agent <build|ask|plan>`. Switch with `/plan`, `/ask`, `/build`, `/mode` or `Tab`, or over RPC with `set_agent_mode`. The line below the editor shows `Plan`, `Ask` or `Build`.
- **Compaction:** In `settings.json`, `compaction.model` selects the model that summarizes the session. It defaults to the current model. `compaction.thinking` defaults to `low` even when the session uses `xhigh`.
- **Subagents:** `task` starts an `explore` subagent, which has Plan mode's tools, or a `general` one, which has the current mode. Each gets up to 15 turns. If the last turn calls tools or has no text, the subagent gets one more turn without tools to summarize its findings. Subagents can run beside others and cannot start their own. `--tools` and `--exclude-tools` apply to `task` too.
  - Set `subagents.exploreModel`, `subagents.exploreThinking` or `subagents.generalModel` in `settings.json` to override the parent session's defaults. Both subagents and compaction use `provider/id` model names. An unknown model produces a notice and falls back to the current model.
- **Desktop tools:** `--tools +screenshot,+keyboard` lets the model ask to see the focused monitor on Hyprland and to type into a window there. Both ask every time, in Build mode too. Their runtime needs are in [what the binary needs at run time](#what-the-binary-needs-at-run-time).
- **Web tools:** `webfetch` reads one http or https page as plain text, up to 64 KiB of text and a 2 MiB download. It reports redirects and does not follow them. `websearch` reads DuckDuckGo's HTML page, which sometimes answers with a bot check. `--offline` turns both off.
- **Notifications:** The terminal interface calls you back when a call waits for your answer, or when work of 10 seconds or more ends without you stopping it. It sends a desktop notification to Ghostty, Kitty, WezTerm, Foot, iTerm2 and Windows Terminal, and rings the bell in others and in tmux.
  - It stays quiet while the terminal has the focus. If the terminal does not report its focus, it stays quiet for 10 seconds after your last input.
  - `"terminal": {"notifications": false}` in `settings.json`, or `/settings`, turns it off.
- **Todos:** `todowrite` and `todoread` keep a list above the editor. JSON and RPC modes send `todos_updated`, and `get_state` has `todos`. The list is saved as a `custom` session entry with `customType` `todos`. Subagents have no access to it.
- **`serve [--host 127.0.0.1] [--port 4096] [--token <secret>]`:** Serves the session over HTTP and SSE (`/health`, `/state`, `/events`, `/command`), with a web page at `/`.
  - The token can also come from `BLOODBORNE_SERVER_TOKEN`. Without one, the server only answers to localhost and IP addresses and refuses requests from other websites. Anyone who can reach it can run commands, so set a token if you change `--host`.
  - `--port 0` picks a free port. The address is printed to stdout.
  - A client is cut off once 16 MiB wait for it.
- **`attach <url> [--token <secret>]`:** Connects the terminal interface, or print, JSON or RPC mode, to a running `serve`. Quitting it does not stop the server.
- **`doctor`:** Checks the transport, the Blood CLI tools, `blood-bank`, the `blood` compiler, the shell, `gh`, settings, models, hand-off agents, `claude-go` and MCP servers.
- **`completions <bash|zsh|fish>`:** Prints a shell completion script.

## Not ported

- TypeScript extensions, custom TypeScript tools, and the JavaScript Hunt and Code Mode. Extensions are named at startup and not loaded.
- `apps/`, `packages/chord`, `packages/durable`, `packages/env` and `packages/evals`.
- The Rust `bloodc` native, JavaScript and table back ends. Only the bounded VM behind the `blood` tool is ported, in `vm/`.
