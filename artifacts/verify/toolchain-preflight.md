# Experimental compiler preflight | 2026-12-12

Local macOS arm64, `~/Code/projects/bloodc/examples/find.blood`. This example finds the first `fn` byte offset or returns the input byte length. The four expected answers were defined before execution.

| UTF-8 input, no newline | Expected | `bloodc run` | Native build |
| --- | ---: | ---: | ---: |
| `abcfn` | 3 | 3 | 3 |
| `λfn` | 2 | 2 | 2 |
| `xyz` | 3 | 3 | 3 |
| Empty | 0 | 0 | 0 |

`bloodc check` reported two functions. The first native build failed with `rustup: unexpected argument '-C'`. With the directory containing the actual compiler first on the build process's PATH, the build succeeded. No machine configuration changed. These short inputs do not test the SIMD loop, the Pi VM, or official Blood.

* Installed `~/.local/bin/bloodc` SHA-256: `131bba71bf63ae30fd3ddb65ab1ce67a18b3fa82f48972f7726013b428f2dcdd`
* `examples/find.blood` SHA-256: `bc2fcc179793a4c2a4ed8d7cbce1b28cfb7d98ee373101e2bcdc543c0c7b5c2a`
* Native backend: `rustc 1.98.1 (48a229cea 2026-09-01)`. Reproduction from the compiler root:

```sh
out=$(mktemp -d)
compiler=$(rustup which rustc)
PATH="$(dirname "$compiler"):$PATH" ~/.local/bin/bloodc build examples/find.blood -o "$out/find"
printf 'λfn' | ~/.local/bin/bloodc run examples/find.blood
printf 'λfn' | "$out/find"
```

## Reference suite

Prior runs on Node v26.15.0, not a new candidate score. From the corresponding package root use the targeted test command in `AGENTS.md`.

* [40 loop](astra-loop-baseline.log): `packages/agent/test/agent-loop.test.ts`.
* [8 mutation](astra-mutations-baseline.log): `packages/coding-agent/test/{file-mutation-queue,edit-tool-diff-before-write}.test.ts`.
* [63 session](astra-session-baseline.log): `packages/coding-agent/test/suite/agent-session-{tool-orchestration,queue,retry-events,compaction}.test.ts`.
* [5 regressions](astra-regressions-baseline.log): `packages/coding-agent/test/suite/regressions/` cases 11227, 5998, 8935, 9124 and 7048.
