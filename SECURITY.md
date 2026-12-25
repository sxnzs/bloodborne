# Security Policy

Bloodborne is a coding agent that runs on your machine under your user account. This page explains how to report a security problem and what counts as one.

## Reporting a Vulnerability

Report it privately through [GitHub private vulnerability reporting](https://github.com/sxnzs/bloodborne/security/advisories/new). Do not open a public issue for it.

Please include:

- What happens and what an attacker gains
- Steps to reproduce it, or a proof of concept
- The version (`bloodborne --version`) or commit, your system, and relevant settings
- Any workaround you know

Bloodborne is an independent fork. Report problems in Pi to [the Pi maintainers](https://github.com/earendil-works/pi/security), and problems in the Blood toolchain to [the Blood maintainers](https://github.com/anomalyco/blood/security).

## The Boundary

Bloodborne treats your user account, and every file that account can write, as inside the same trust boundary as itself. It has no sandbox. Commands the model runs can do what you can do. For stronger isolation, run it in a container or a virtual machine.

Plan mode, Ask mode, project trust and the filter that keeps provider keys from shell commands are checks at run time. They prevent accidents and are not a sandbox.

Use it in repositories you trust. Instructions in files such as `AGENTS.md`, or in comments, can steer the model, and nothing here can rule that out.

## In Scope

- A call that runs in Plan mode although it can change something, or in Ask mode without a yes
- A project that loads its settings, MCP servers or skills before it is trusted
- A credential that Bloodborne puts into arguments, logs, errors, sessions or requests to the wrong provider
- Access to a `bloodborne serve` session without its token, or from another website
- Terminal output that escapes the interface and controls the terminal

## Out of Scope

- What a command does after you, or Build mode, let it run
- Prompt injection that stays within what the current mode allows
- Skills, MCP servers and hand-off programs that you installed
- Attacks that already need write access to your files, such as `~/.pi/agent`
- A server you exposed to a public network, or settings you weakened on purpose
- Credentials that belong to someone else
