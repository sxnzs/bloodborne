# Bloodborne

<p align="center">
  <img alt="Bloodborne" src="artifacts/mascot/bloodborne-banner.png" width="100%">
</p>

Bloodborne is an MIT-licensed fork of [Pi](https://pi.dev) v1.9.1, ported to 100% native [Blood](https://blood-lang.org/). The port lives in [`blood/`](blood/README.md) and is the main Bloodborne deliverable: a coding agent that builds to one standalone 7.9 MB release binary and needs no Node at run time. It reads the same `~/.pi/agent` profile and v3 JSONL sessions as Pi.

## Quickstart

```bash
git clone https://github.com/sxnzs/bloodborne.git
cd bloodborne/blood
blood test
blood build app --release -o out/bloodborne
./out/bloodborne
```

You need the [Blood toolchain](https://blood-lang.org/) (built with v0.0.19). At run time the binary calls `/usr/bin/curl` for model requests, and it looks for `bgrep`, `bfd`, `bdu`, `bjq` and `bawk` in `~/.local/bin` or `BLOODBORNE_BIN_DIR`. [`blood/README.md`](blood/README.md#what-the-binary-needs-at-run-time) lists what stops working without each one.

Inside a session, `/login` connects a provider. Other ways to start:

```bash
./out/bloodborne --plan                      # read-only Plan mode
./out/bloodborne -p "Summarize this repo"    # print the reply and exit
./out/bloodborne --mode json "List the TODOs"  # one JSON event per line
./out/bloodborne mcp list                    # configured MCP servers
```

## What the native port includes

- **Providers:** 9 wire APIs (Anthropic Messages, OpenAI Completions, OpenAI Responses, OpenAI Codex Responses, Google Gemini, Google Vertex, Azure OpenAI Responses, Bedrock Converse, Mistral Conversations), plus `models.json` endpoints.
- **HTTPS:** requests go through `/usr/bin/curl` by default, with secrets on stdin and never in arguments. Blood documents its own TLS as unaudited, so it is opt-in with `BLOODBORNE_TRANSPORT=native`.
- **Tools:** `read`, `write`, `edit` and `bash`. Five native Blood CLI tools (`bgrep`, `bfd`, `bdu`, `bjq`, `bawk -safe`) replace `grep`, `find` and `ls`. `blood_scout` samples where a symbol is defined, used and tested in one call. `--tools +blood` adds a bounded VM, written in Blood, that runs several tool calls in one program and returns only the result.
- **MCP client:** stdio and Streamable HTTP servers, `tool_search`, resources, `--no-mcp`, and `bloodborne mcp <list|add|remove>`.
- **Plan and Build modes:** Plan mode allows only read-only tools; Build mode allows all active tools. Start with `--plan` or `--agent <build|plan>`, and switch with `/plan`, `/build`, `/mode [build|plan]` or `Tab`.
- **Subagents:** the `task` tool hands work to a subagent with its own context, for up to 15 turns. `explore` is read-only; `general` uses the tools of the current mode. Subagents cannot start other subagents. `--tools` and `--exclude-tools` apply to `task` too.
- **Interfaces:** terminal UI, print, JSON and RPC modes. The terminal UI has `/tree`, `/fork`, `/clone`, `/resume`, `/settings`, `/scoped-models`, `/login`, `/logout`, `/trust` and `/share` (a secret gist through `gh`).
- **Pi compatibility:** settings, credentials, skills, prompt templates and sessions come from `~/.pi/agent`. TypeScript extensions do not run in the port.

The workspace has 11 packages (`wire`, `oauth`, `ai`, `catalog`, `vm`, `tools`, `mcp`, `front`, `front/harness`, `agent`, `app`), and `blood test` passes 683 tests across them.

The port identifies itself as `bloodborne`, including for the Codex login. It leaves out Google AI Ultra OAuth and GitHub Copilot, and refuses Anthropic subscription tokens (`sk-ant-oat*`), because those would mean posing as another product.

### Roadmap

Not implemented yet:

- **Stage 3B:** `webfetch` and `websearch` tools, and a session todo list.
- **Stage 3C:** `bloodborne serve` and `bloodborne attach`, for several clients on one session over HTTP and SSE.

## Experimental TypeScript + `bloodc` Fork

The repository root still holds the earlier experiment: Pi's TypeScript agent with `bloodc`, a Rust compiler and VM for a subset of Blood. It needs Node and is separate from the native binary.

- [`BLOOD.md`](BLOOD.md#build-and-verify-without-a-pi-profile): setup, then `npm run build:bloodborne`, `npm run verify:bloodborne` and `./bloodborne`.
- [`compiler/README.md`](compiler/README.md): the `bloodc` compiler. The [Blood programs](packages/agent/blood) it builds for the agent are in `packages/agent/blood`.
- Benchmarks: a [paired CLI pilot](artifacts/verify/agent-baseline/README.md) against Pi with a live model, and [offline benchmarks](artifacts/DREAM.md) of the scheduler, VM and Hunt Mode. They measure this fork, not the native binary.

The static project site is in [`site/`](site/README.md).

## Open Source & Credits

Bloodborne is MIT-licensed and built directly on [Pi](https://pi.dev) (v1.9.1, Copyright (c) 2026 Earendil Inc.) and [Blood](https://blood-lang.org/) (Anomaly / OpenCode). The experimental `bloodc` compiler in `compiler/` is an independent subset compiler, not Anomaly's upstream compiler. Upstream Pi's Google AI Ultra OAuth client (`PI_GOOGLE_AI_ULTRA_CLIENT`) and `.github/` workflows have been removed.

## Upstream Pi

The installation commands below install stock Pi, not Bloodborne.

<p align="center">
  <a href="https://pi.dev">
    <img alt="pi logo" src="https://pi.dev/logo-auto.svg" width="128">
  </a>
</p>
<p align="center">
  <a href="https://www.npmjs.com/package/@earendil-works/pi-coding-agent"><img alt="npm" src="https://img.shields.io/npm/v/@earendil-works/pi-coding-agent?style=flat-square" /></a>
</p>

Pi is a minimal, extensible agent harness that you can make your own.

Adapt Pi to your workflows, not the other way around. Customize Pi with [extensions](packages/coding-agent/docs/extensions.md), [skills](packages/coding-agent/docs/skills.md), [prompt templates](packages/coding-agent/docs/prompt-templates.md), and [themes](packages/coding-agent/docs/themes.md). Bundle them as [Pi packages](packages/coding-agent/docs/packages.md) and share via npm or git.

Pi ships with powerful defaults but skips features like sub-agents and plan mode. Ask Pi to build what you want, or install a package that does it your way.

Use Pi [interactively](packages/coding-agent/docs/usage.md), automate it in [print or JSON mode](packages/coding-agent/docs/cli.md), control it over [RPC](packages/coding-agent/docs/rpc.md), or build apps with the [Pi TypeScript SDK](packages/coding-agent/docs/sdk.md). See [OpenClaw](https://github.com/OpenClaw/OpenClaw) for a real-world integration.

## Getting started

Install the command-line interface:

```bash
curl -fsSL https://pi.dev/install.sh | sh
```

On Windows:

```shell
powershell -c "irm https://pi.dev/install.ps1 | iex"
```

The installer pins all dependencies and updates Pi with `pi update`. Alternatively, install directly with npm, which does not pin transitive dependencies:

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
```

Pi requires Node.js 22.19 or newer. The macOS, Linux, and Windows installers can install it if needed. Pi does not require dependency lifecycle scripts for a normal npm installation.

Start Pi in the directory where you want it to work:

```bash
cd /path/to/project
pi
```

For a built-in AI provider, run `/login` inside Pi to connect a subscription or API key. Then give Pi a task.

See the [documentation](https://pi.dev/docs/latest) for full setup and usage instructions, or [visit pi.dev](https://pi.dev) for demos.

## Run with Nix

```bash
nix run github:earendil-works/pi/stable
```

`stable` points at the latest release. Install it with `nix profile add github:earendil-works/pi/stable` and update with `nix profile upgrade pi`. Use a release tag such as `github:earendil-works/pi/v1.0.0` to pin a version, or `github:earendil-works/pi` for unreleased changes on `main`. Nix builds Pi from source.

Supports ARM64 and x86-64 on Linux and macOS. Use `nix build .` or `nix run .` to build or run your checkout.

Nix builds are offline, so the bundled model data comes from a pi.dev model catalog revision pinned in `nix/model-catalog.json`. At runtime, Pi still overlays newer catalog data from pi.dev as usual. The Nix workflow replaces the pin on `main` when it no longer matches the checkout, for example after a provider is added or gains a new model type. To refresh it by hand:

```bash
npm run update:model-catalog-pin
```

## Packages

This monorepo contains the Pi CLI and its supporting libraries.

| Package | Description |
|---------|-------------|
| **[@earendil-works/chord](packages/chord)** | Object runtime for apps across processes: contracts, documents, a store, links, plugins with hot reload, HTTP, workers, web and terminal clients |
| **[@earendil-works/pi-telemetry](packages/telemetry)** | Vendor-neutral telemetry contracts, reference adapter, conformance tests, and typed schemas |
| **[@earendil-works/pi-ai](packages/ai)** | Unified multi-provider LLM API (OpenAI, Anthropic, Google, etc.) |
| **[@earendil-works/pi-durable](packages/durable)** | Durable conversation, task, and document runtime |
| **[@earendil-works/pi-agent-core](packages/agent)** | Agent runtime with tool calling and state management |
| **[@earendil-works/pi-coding-agent](packages/coding-agent)** | Interactive coding agent CLI |
| **[@earendil-works/pi-tui](packages/tui)** | Terminal UI library with differential rendering |

For Slack/chat automation and workflows see [earendil-works/pi-chat](https://github.com/earendil-works/pi-chat).

## Permissions & Containerization

Pi does not include a built-in permission system for restricting filesystem, process, network, or credential access. By default, it runs with the permissions of the user and process that launched it.

If you need stronger boundaries, containerize or sandbox Pi. See [packages/coding-agent/docs/containerization.md](packages/coding-agent/docs/containerization.md) for three patterns:

- **Gondolin extension**: keep `pi` and provider auth on the host while routing built-in tools and `!` commands into a local Linux micro-VM.
- **Plain Docker**: run the whole `pi` process in a local container for simple isolation.
- **OpenShell**: run the whole `pi` process in a policy-controlled sandbox.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and [AGENTS.md](AGENTS.md) for project-specific rules (for both humans and agents).  Longer term plans for Pi can also be found in [RFCs](https://rfc.earendil.com/keyword/pi).

## Development

```bash
npm install --ignore-scripts  # Install all dependencies without running lifecycle scripts
npm run build         # Refresh model data, then build all packages
npm run build:offline # Rebuild using existing model data without network access
npm run check         # Lint, format, and type check
./test.sh            # Run tests (skips LLM-dependent tests without API keys)
./pi-test.sh         # Run pi from sources (can be run from any directory)
```

### Using local packages outside the monorepo

Build every public package into one coherent local artifact set:

```bash
npm run pack:packages -- --out .artifacts/pi-packages
```

This refreshes model data before building `pi-ai`. To avoid network access when
model data is already hydrated, pass `--offline-model-data`.

Then configure an external project to consume one package and resolve all of
its Pi dependencies from the same artifact set. npm is the default:

```bash
node scripts/use-local-packages.mjs \
  --manifest .artifacts/pi-packages/manifest.json \
  --consumer ../my-project \
  --package @earendil-works/pi-durable \
  --package @earendil-works/pi-agent-core
cd ../my-project
npm install --ignore-scripts
```

For a pnpm project, point `--consumer` at the workspace root:

```bash
node scripts/use-local-packages.mjs \
  --manifest .artifacts/pi-packages/manifest.json \
  --consumer ../my-project \
  --package @earendil-works/pi-agent-core \
  --package-manager pnpm
cd ../my-project
pnpm install --ignore-scripts
```

Repeat `--package` for each direct dependency. The command updates the
consumer's `package.json` with content-addressed local `file:` references. It
writes transitive overrides to `package.json` for npm or `pnpm-workspace.yaml`
for pnpm. Keep the artifact directory available while installing or updating
the consumer. Re-run both commands after changing Pi source.

## Building standalone binaries from release source

GitHub releases include a versioned source archive covered by the release's `SHA256SUMS` file. Extract it and run the same build script used for the official standalone binaries:

```bash
VERSION="<release-version>"
tar -xzf "pi-${VERSION}-source.tar.gz"
cd "pi-${VERSION}"
./scripts/build-binaries.sh --offline-model-data --platform linux-x64 --out "$PWD/out"
```

The archive includes release model data and native prebuilds. `--offline-model-data` uses that model data without refreshing provider catalogs. The script installs dependencies and builds the executable with its runtime assets; pass `--skip-install` if dependencies are already provided.

## Supply-chain hardening

We treat npm dependency changes as reviewed code changes.

- Direct external dependencies are pinned to exact versions. Internal workspace packages remain version-ranged.
- `.npmrc` sets `save-exact=true` and `min-release-age=2` to avoid same-day dependency releases during npm resolution.
- `package-lock.json` is the dependency ground truth. Pre-commit blocks accidental lockfile commits unless `PI_ALLOW_LOCKFILE_CHANGE=1` is set.
- `npm run check` verifies pinned direct deps, native TypeScript import compatibility, and the generated coding-agent install lock.
- The pi.dev installer installs from `packages/coding-agent/install-lock/`, generated from the root lockfile, to pin transitive deps. The npm package does not pin transitive deps.
- Local release smoke tests and npm publication use the same tarball packer; npm publishes the validated tarballs rather than repacking workspace directories.
- Local release installs, documented npm installs, and `pi update --self` use `--ignore-scripts` where supported.
- CI installs with `npm ci --ignore-scripts`, and a scheduled GitHub workflow runs `npm audit --omit=dev` plus `npm audit signatures --omit=dev`.
- Install lock generation has an explicit allowlist for dependency lifecycle scripts; new lifecycle-script deps fail checks until reviewed.

## Share your OSS coding agent sessions

If you use Pi or other coding agents for open source work, please share your sessions.

Public OSS session data helps improve coding agents with real-world tasks, tool use, failures, and fixes instead of toy benchmarks.

For the full explanation, see [this post on X](https://x.com/badlogicgames/status/2037811643774652911).

To publish sessions, use [`badlogic/pi-share-hf`](https://github.com/badlogic/pi-share-hf). Read its README.md for setup instructions. All you need is a Hugging Face account, the Hugging Face CLI, and `pi-share-hf`.

You can also watch [this video](https://x.com/badlogicgames/status/2041151967695634619), where I show how I publish my `pi-mono` sessions.

I regularly publish my own `pi-mono` work sessions here:

- [badlogicgames/pi-mono on Hugging Face](https://huggingface.co/datasets/badlogicgames/pi-mono)

## License

MIT

### Forks and the Google AI Ultra plan sign-in

Upstream Pi's Google AI Ultra plan sign-in used a Google OAuth client approved for Pi only (`PI_GOOGLE_AI_ULTRA_CLIENT`). Bloodborne has already removed that client from `packages/coding-agent/` and never included it in `blood/`. `@earendil-works/pi-ai` ships no client; see "OAuth Providers" in [`packages/ai/README.md`](packages/ai/README.md#oauth-providers).

<p align="center">
  <a href="https://pi.dev">pi.dev</a> domain graciously donated by
  <br /><br />
  <a href="https://exe.dev"><img src="packages/coding-agent/docs/images/exy.png" alt="Exy mascot" width="48" /><br />exe.dev</a>
</p>
