# Changelog

What changes for you in each release. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and dates are in UTC.

## [Unreleased]

### Changed

- Find declarations and callers with `blood map` and `blood show` when `blood_scout` runs in a Blood workspace.
- Disconnect a slow `serve` client once 16 MiB wait for it, instead of 64 MB.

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

[Unreleased]: https://github.com/sxnzs/bloodborne/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.4.0
[0.3.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.3.0
[0.2.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.2.0
[0.1.0]: https://github.com/sxnzs/bloodborne/releases/tag/v0.1.0
