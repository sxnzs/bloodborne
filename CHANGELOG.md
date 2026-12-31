# Changelog

What changes for you in each release. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and dates are in UTC.

## [Unreleased]

### Fixed

- Send the text after `/plan`, `/ask` and `/build` in the new mode. It was dropped without a word. While the agent is working, the text goes back into the editor and a notice says so. ([#34](https://github.com/sxnzs/bloodborne/issues/34))

## [0.5.3] - 2026-12-31

### Fixed

- Count `PI_OFFLINE` as `--offline` when it is `1`, `true` or `yes`. The help promised it, but the variable did nothing.
- Say on stderr why models are missing from `--list-models`, such as a mistake in `models.json`.
- Say in `mcp list` that `.pi/mcp.json` was skipped because the folder is not trusted, and how to turn it on. With a damaged `trust.json` it shows the error and exits with 1.
- Keep `@` completion open after you pick a folder with a space in its name, so that you can go on to a file in it. ([#21](https://github.com/sxnzs/bloodborne/issues/21), thanks @Ankitkumar1141)
- Refuse `mcp add` when the name differs from another server's in the same file only in `-` and `_`. The second entry was saved but never loaded. ([#20](https://github.com/sxnzs/bloodborne/issues/20), thanks @Saksham576)

## [0.5.2] - 2026-12-30

### Fixed

- Do not replace another file with an exported page. `bloodborne --export a.jsonl b.jsonl` wrote the page over `b.jsonl`. Now an HTML export refuses a file that exists unless its name ends in `.html` or `.htm`; an earlier page is still replaced.
- Refuse `--export` and `/export` when the target is the session itself.
- Say that no model matches when a `--list-models` search finds nothing, instead of asking you to sign in. ([#10](https://github.com/sxnzs/bloodborne/issues/10))
- Refuse `mcp add` with `--env` for a `--url` server or `--header` for a local command, instead of leaving the value out without saying so. ([#11](https://github.com/sxnzs/bloodborne/issues/11))
- Close `/settings` with the reason when you are attached to a server, instead of staying on "Loading…". ([#12](https://github.com/sxnzs/bloodborne/issues/12))
- Say "Not a valid pattern" in `/resume` when a `re:` search has a mistake. ([#13](https://github.com/sxnzs/bloodborne/issues/13))
- Warn in `doctor` when a setting has a value that cannot be used. ([#14](https://github.com/sxnzs/bloodborne/issues/14))

## [0.5.1] - 2026-12-29

### Added

- Add a download for macOS on Apple Silicon (`bloodborne-macos-arm64.tar.gz`), a checksum-verifying installer (`scripts/install.sh`), and macOS clipboard image/text pasting (`pngpaste` and `pbpaste`).
- On Hyprland, `--tools +screenshot,+keyboard` lets the model ask to see the focused monitor or type into a window. Each call needs your approval, even in Build mode.
- Agents under `acp.agents` in `settings.json` that speak the Agent Client Protocol appear in `/model` as `acp/<id>`. Their own tools are refused unless your user-level settings have `"autoApproveTools": true` under `acp`.
- Antigravity models from an installed, signed-in `agy` appear in `/model` and use Bloodborne's tools, with its catalog read from the ACP session.
- When you look at another window, a notification or the terminal bell says that a call waits for your answer, or that work of 10 seconds or more has ended. Turn it off with `terminal.notifications` in `/settings`.
- After you quit, the shell shows the session's name and the command that resumes it.
- In fullscreen mode, terminals that support it show in their tab or the taskbar that work is under way or waits for your answer.
- Plain read commands in `bash` (`cat`, `head`, `wc`, `stat` and others) run as [blood-bank](https://github.com/arxhr007/blood-bank) tools when it is installed under `$XDG_DATA_HOME/blood-bank/bin` or `~/.local/share/blood-bank/bin`.
- Fullscreen text selection with left-button drag, double-click word, and triple-click row copy through OSC 52 (toggleable via `fullscreenCopyOnSelect` in `/settings`).
- Direct Google AI Ultra (`google-interactions`) OAuth 2.0 PKCE + ES256 DPoP sign-in, best-effort token revocation on `/logout`, and all five pilot models (`gemini-helium`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-carbon`, `gemini-3.5-flash-lite`) when configured with a Google-approved Desktop client (`BLOODBORNE_ULTRA_CLIENT_ID` / `BLOODBORNE_ULTRA_CLIENT_SECRET`); also sends `x-goog-api-client: bloodborne/<version>` on `google` and `google-vertex`.

### Changed

- Build from source with Blood v0.0.24.
- `/hotkeys` opens a list you can search, grouped by where each key works. It no longer fills the transcript.
- The working row names the command or tool that runs and how long it has taken. In Ask mode, it and the window title say when a call waits for your answer.
- A long edit shows its first 16 rows. `Ctrl+O` shows the rest.
- After `Ctrl+C`, the editor says that a second press quits. You have 1.5 seconds for it, instead of half a second.
- In fullscreen mode, the session is a centered column of at most 120 cells, the title stays at the top, and the `/` and `@` menus open above the editor, which keeps its place.
- A light passes over the working row and the context line while work is under way, and once over the name of a new session. An idle screen does not move.
- Cache the Antigravity ACP model catalog on disk (`BLOODBORNE_REFRESH_MODELS=1` refreshes it) and start enabled MCP servers in parallel.
- Route direct `bgrep`/`bfd`/`bdu`/`bjq`/`bawk` calls, extra `rg`/`grep`/`fd`/`du` flags, and `base32`/`sum`/`strings`/`rev`/`paste`/`nproc`/`whoami`/`id` through native Blood binaries, falling back to `blood-bank` when a Blood CLI binary is missing from `BLOODBORNE_BIN_DIR`.
- Speed up subprocess pipe reads, `edit` matching and diffing, v3 session listing, and `@` file completion (via `bfd` when installed).
- Batch `blood_scout` caller queries, fall back to `blood map --outline --json` for private Blood symbols, add `search_literal`/`files_matching`/`tracked_files`/`files_ext` Hunt Mode VM helpers, and report `blood-bank` and `blood` status in `doctor`.

### Fixed

- Do not crash when a `bash` command has an accented or other non-ASCII character outside single quotes, as in `cat café.txt`. Versions 0.3.0 to 0.5.0 do.
- Keep your draft when `Ctrl+C` clears the editor: `Up` brings it back.
- Fit wide tables to the screen by wrapping inside their cells. On narrow screens, show each row as a list.
- Show working shortcuts in `/hotkeys` and honor custom keys in `/tree` and `/scoped-models`.
- Start with `hideThinkingBlock` and `treeFilterMode` from your settings. Hide the unused Share destination option.
- Tell the parent when a subagent reaches 15 turns with work left to do.
- Send `DELETE` when closing an MCP session over the native HTTP transport.
- Send truncated `bash` results to the shell, so the last 2000 lines and the saved full output are kept instead of the first lines.
- Include `<tools>` and `<rules>` in `explore` and `general` subagent prompts alongside their custom preamble.
- Check `~/.blood/bin/blood` before `~/.blood/default/bin/blood` when locating the `blood` compiler for `blood_scout`.

## [0.5.0] - 2026-12-27

### Changed

- Find declarations and callers with `blood map` and `blood show` when `blood_scout` runs in a Blood workspace.
- Disconnect a slow `serve` client once 16 MiB wait for it, instead of 64 MB.
- Leave out MCP tools that a `--tools` list does not name. Add `mcp__*` to keep them all. A list that names MCP tools brings `tool_search` with it. The MCP resource tools need their own names on the list.

### Fixed

- Show the whole edit when Ask mode asks.
- Report a new mode over RPC when it takes effect.
- Compact in time on models with a small context window, and not after every turn.
- Keep the text of a reply you stop with `Esc`, so the model can go on from it.
- Wait as long as the provider asks (`Retry-After`) before trying again, up to `retry.maxAgentDelayMs`.
- Refuse binary files in `read`.
- Stop `write` from replacing a file that changed since the model last saw it.
- Stop MCP calls that still wait their turn when you press `Esc`.
- Reconnect to an MCP server that died, on the next call to it.
- Select No when you paste while Ask mode waits for an answer.
- Exit with an error code when a `--mode json` run fails.
- Answer only the oldest waiting RPC command when an error arrives.
- Stop an edit or a write when its file is deleted while it runs, instead of creating the file again.

### Security

- Keep provider API keys from local MCP servers. Put a key that a server needs in its own `env` in `mcp.json`.
- Refuse more arguments of `bfd`, `bdu` and `bgrep`. In Plan mode, some arguments of `bfd` could run another program.

## [0.4.0] - 2026-12-24

### Added

- Add Ask mode (`--ask`, `/ask` or the ASK button in `serve`), which waits for your yes before edits, commands, MCP calls and hand-offs. RPC clients get `approval_request` and reply with `answer_approval`.
- Add a download for Linux x64. It needs a CPU with AVX2.

### Changed

- Keep provider API keys from `bash` and `!` commands. Set `"shellApiKeys": true` in your user-level `settings.json` to pass them on. A project cannot set it.
- Use Bloodborne's tools when you chat with Claude on a Claude plan. Claude Code's own tools, hooks, instructions and permission settings are off there. This relies on undocumented details of Claude Code, so an update of `claude` can break it.
- Return to the mode you came from when `Tab` leaves Plan mode.
- Lower the glibc version the downloads need from 2.42 to 2.36.
- Leave the version out of archive names, so links to the latest release stay the same.
- Speed up long sessions and use less memory for them.

### Fixed

- Tell the model that a call may already have run when a crash or kill cut it off.

## [0.3.0] - 2026-12-23

### Added

- Add `bloodborne claude-go`, which runs your installed `claude` on an OpenCode Go plan.
- Add `bloodborne completions <bash|zsh|fish>`.
- Add Claude Opus 5.6 and Sonnet 5.6 to the model catalog.
- Use the Blood CLI tools in `read`, `edit` and `bash` when they are installed.
- Show a welcome screen, a terminal title, a live `/theme` preview and completion for more command arguments.
- Show what each provider needs in `/login` and `auth list`.
- Add model and thinking selectors, a context gauge and colored diffs to the `serve` web page.

### Changed

- Keep MCP tools off in Plan mode and `explore` subagents, whatever their `readOnlyHint` says. Set `"trustReadOnlyHint": true` for a server in your user-level `mcp.json` to allow them. A project cannot set it.
- Make `blood` the default dark theme. `/theme yharnam` brings the old one back.
- Use color only for what runs, fails or needs attention.
- Lay out `doctor`, `auth list`, `--list-models` and `--help` for reading, and respect `NO_COLOR`.
- Open large sessions faster and with less memory.
- Rename the repository's branch from `blood` to `main`. Existing clones need to switch.

### Removed

- Remove Pi's TypeScript packages and the earlier TypeScript fork. Both stay at tag `v0.2.0`.

### Fixed

- Respect `--exclude-tools edit,write,bash` when Claude is the chat model.
- Give `gemini-helium` a thinking level instead of a token budget.
- Find `*_tests.blood` files and `fn Type.method` with `blood_scout`.

## [0.2.0] - 2026-12-23

### Added

- Chat with Claude on your Claude plan through Anthropic's own `claude`.
- Hand whole tasks to `claude`, `agy`, `copilot`, `gemini` or `codex`, each with its own sign-in.
- Add `bloodborne auth <list|login|logout>`.
- Add the `yharnam`, `clocktower` and `hunters-dream` themes, and a new look for tool cards and the status rows.
- List the installed agent programs in `doctor`.

### Fixed

- Say when a used-up ChatGPT plan resets, instead of trying again.

## [0.1.0] - 2026-12-23

First release: Pi v1.9.1 ported to Blood, for Linux ARM64.

### Added

- Run as one binary with no Node, on the same `~/.pi/agent` profile and sessions as Pi.
- Use nine provider wire APIs, and your own endpoints in `models.json`.
- Send HTTPS through `/usr/bin/curl`, or through Blood's own TLS with `BLOODBORNE_TRANSPORT=native`.
- Use `read`, `write`, `edit`, `bash`, the five Blood CLI tools, `blood_scout` and Hunt Mode (`--tools +blood`).
- Connect to MCP servers over stdio or Streamable HTTP.
- Plan first in Plan mode, and give tasks to subagents.
- Read web pages, search the web and keep a todo list.
- Share a session with `bloodborne serve` and `attach`, and check your setup with `doctor`.

[Unreleased]: https://github.com/sxnzs/bloodborne/compare/v0.5.3...HEAD
[0.5.3]: https://github.com/sxnzs/bloodborne/releases/tag/v0.5.3
[0.5.2]: https://github.com/sxnzs/bloodborne/releases/tag/v0.5.2
[0.5.1]: https://github.com/sxnzs/bloodborne/releases/tag/v0.5.1
[0.5.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.5.0
[0.4.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.4.0
[0.3.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.3.0
[0.2.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.2.0
[0.1.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.1.0
