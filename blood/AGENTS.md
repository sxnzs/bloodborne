# Working on the native port

These rules are for `blood/`, which is the program. The root `AGENTS.md` still applies for style, Git, issues and releases.

## Read first

1. `README.md`: the packages, "Layout" (where each kind of change belongs) and "Decisions".
2. `~/.blood/default/share/skill/SKILL.md` and its `references/`: the language as the installed compiler has it. Blood is pre-alpha, so do not write it from memory. `blood guide <topic>` has the same offline.
3. The TypeScript file the "Layout" table names, when you port or compare behavior. It is in [Pi v1.9.1](https://github.com/earendil-works/pi/tree/v1.9.1), not in this repository.

## Commands

Run these in `blood/`:

- While editing: `blood check`, then `blood test <package>` or `blood test -k "<part of a test's name>"`. A `blood test` run that matches zero tests exits `2` (`no matching tests`); do not report that as a passing run.
- Before a commit: `blood check` and `blood test`. `blood lint` has old findings; add none.
- For the terminal interface, startup or a release: `../scripts/verify-native.sh`. It also builds `out/bloodborne` and drives it in a pseudo-terminal.

## Rules

- Keep Bloodborne faster, more concise, and more token-efficient than vanilla Pi. Reject workarounds; fix root causes and keep cold bugfixes simple.
- Treat caches, timeouts, limits, and caps as crutches until the underlying code path is fast; keep only genuine security or protocol bounds (such as Hunt Mode VM isolation or external API payload limits).
- For hot paths and scaling bottlenecks, compute the hardware bound first (memory/disk bandwidth, cycles, cores, 8.33 ms 120 Hz frame budget, token budget), iterate until near it, and keep only measured gains.
- No function in `vm` may have a `std.sys` service in its `needs`. That is what keeps Hunt Mode programs away from the machine: a program asks for a tool with `vm.Step.Call`, and `tools/cli/blood_tool.blood` decides and runs it. `caps: []` in the manifest does not enforce this in Blood 0.0.19; it only stops a package from providing real layers.
- `README.md` says which package may depend on which; add no other edge. `front` never calls a provider or a tool; it sends commands and shows events.
- A folder inside a package is only a place and keeps the package's namespace. A new `package.blood` is for a boundary of capabilities, C code or optional dependencies.
- A new tool states its `access`. Take the strictest one that is true, and never take it from what an outside program says about itself.
- Secrets never go into arguments, errors or logs. `curl` reads them from stdin.
- The four core tools reach the five Blood CLI binaries and blood-bank's tools only through `tools/native.blood`, and fall back to their own path when a binary is missing; blood-bank's tools are never model-visible tools. Routing a shell command means the same arguments and the same result; anything else stays with the shell.
- In Blood workspaces, `blood_scout` queries `blood map --sig --json` and `blood show --callers --json` with a minimal environment (never provider secrets), preserves compiler diagnostics when the binary is missing or a query fails, and falls back explicitly to `bgrep`/`bfd` instead of reporting failed queries as empty results.
- `agent/export_html/export_assets.blood` and `ai/models/catalog_data.blood` are generated or copied; do not edit them by hand.
- Tests sit beside the file they test as `*_tests.blood`, and use layers (`std.sys.MemFs`, `std.sys.Clock.Fixed`, the fakes in `agent/testing`) instead of the network or the user's profile. A fixed bug gets a test that fails without the fix.
