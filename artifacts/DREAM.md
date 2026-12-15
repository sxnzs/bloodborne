# Bloodborne: where we left off | 2026-12-13

This log covers offline runtime design, verification, and local timings through 2026-12-13. For complete tasks with a live model, see the [paired CLI pilot](verify/agent-baseline/README.md).

**Bloodborne** is our fork of Pi. **Hunt Mode** lets the agent script multi-step work in **Blood**. **Dream** is the runtime behind it.

## What we decided

**Goal:** Give the model one scripting tool, `hunt`, alongside direct tools for simple actions. Dream should enforce limits and resume interrupted work without asking the model to reconstruct state. The host checks permissions on every dispatch and records what happened. Trusted tools can run natively. Never run model-generated native binaries directly.

**What the launcher supports:** With [`--hunt-file`](../BLOOD.md#hunt-mode), `hunt` is the only scripting tool for that session. Without it, `blood` runs VM programs and `codemode`, when enabled, runs JavaScript. The launcher leaves stock Pi unchanged. The bootstrap compiler is our experimental `bloodc`, not Anomaly's compiler.

## Where to resume

**Decision for bounded workflows:** prefer direct execution of a checked plan. Keep the VM as a comparison for programs the plan cannot express. Never switch engines silently. The [first comparison](verify/pi-blood/dream.log) measured plan production. The [search comparison](verify/pi-blood/dream-search.log) measures whether a VM is needed to execute a conditional workflow.

1. **Done locally:** froze the [reference sources and tool digests](verify/pi-blood/reference/manifest.txt). The [agent](verify/pi-blood/reference/agent.log), [runtime](verify/pi-blood/reference/runtime.log) and [session](verify/pi-blood/reference/session.log) suites passed 366 tests before the fix. Both direct and scripted edits [changed m² to m2](verify/pi-blood/red.log) on disk, in the preview and in the patch. The host now maps fuzzy matches back to original spans. [247 targeted tests](verify/pi-blood/green.log) and [nine isolated checks](verify/pi-blood/isolated.log) passed after the change. The final reread detects changes before writing but cannot exclude a concurrent external write after that read.
2. **Done offline:** [one trusted Blood policy](../packages/agent/blood/dream.blood) drives three paths. The [host](../scripts/dream/fixture.mjs) exits inside the edit tool's write callback after flushing the file. A new process with read permission only checks the saved intent against the file. The [parent](../scripts/verify-dream.mjs) checks the write trace separately from the receipt and compares disk bytes. All three paths verified one write and intact `m²`, preserved a competing edit and stopped on uncertain completion. No model ran.
3. **Done offline:** a trusted branch can skip aggregation on an empty search and resume from a saved search result without a VM. Both paths rejected stale inputs, revoked access and exhausted call budgets. The receipt is synthetic and held in memory. This is not general script suspension or authenticated session storage.
4. **Done offline:** the [example Blood source](../packages/agent/blood/count-exports.blood) now compiles to a versioned graph. [Dream](../scripts/dream/graph.mjs) validates all dependencies, both branches and grants before dispatch. The graph runs without a Blood VM. The host is still JavaScript.
5. **Blood bootstrap:** [lower.blood](../packages/agent/blood/lower.blood) reads a restricted query as data. [schedule.blood](../packages/agent/blood/schedule.blood) checks the resulting plan and selects one request at a time. This is an independent path, not a replacement for the full Rust compiler.
6. **Done in Pi:** the [Hunt bridge](../packages/coding-agent/src/extensions/codemode/dream.ts) calls the trusted native compiler and scheduler. It passes snapshots to native tools without starting Bash. Single-use requests bind the tool, file and operation. The [session verifier](../scripts/verify-hunt.mjs) checks permission denial, cancellation at dispatch, forged requests, changed arguments, invalid input, output limits, links and actual CLI registration. Hook policies must cover `dream_bgrep` and `dream_bawk` directly. Do not rely on shell-only hooks.
7. **Done for direct edits:** [splice.blood](../packages/agent/blood/splice.blood) maps normalized UTF-16 ranges into original UTF-8 bytes, including CRLF and supplementary characters. It reconstructs the selected file in memory. TypeScript still matches fuzzy text, generates the preview, checks normalized agreement and performs the guarded write. Hunt has no edit capability. [245 differential comparisons](verify/pi-blood/splice.log) cover Unicode, adjacent changes, deletion and line endings. [172 targeted tests](verify/pi-blood/hunt-regression.log) cover existing behavior.

## Offline Blood stages

[turn.blood](../packages/agent/blood/turn.blood) classifies a completed response, decides whether all tools requested termination and selects the next queue action. The [offline comparison](verify/pi-blood/turns/README.md) now checks complete faux-provider requests, not just the [old summaries](verify/pi-blood/turn.log). All six paths matched Pi on 31 conversations, 63 requests and 3,392 observations each. Checking the caller's history exposed a resume bug that comparing only the return value missed. The fix is confined to the offline driver.

Keep the live loop in TypeScript. In the [benchmark](verify/pi-blood/turns/summary.txt), calling Blood-generated JavaScript for every decision missed the 10% warm p95 limit on all eight workloads. A 62-entry table that combines groups of flags met the latency and memory limits on all eight, at the cost of extra startup time. Neither result measures a native loop or model latency. [Reproduce the comparison](../BLOOD.md#compare-complete-offline-conversations).

The [persistent native worker](verify/pi-blood/worker/README.md) matched the frozen traces, but p95 turn time rose by 102.3% to 398.8% on the eight primary workloads. One process handled 390,400 warm requests including warmup. Communication still cost more than the policy. Filling the grouped table with native answers before startup passed all eight comparisons, with at most 6.8% more p95 time and 0.3% more p95 peak memory. This remains a JavaScript controller. [Repeat on a second host](../BLOOD.md#benchmark-the-persistent-worker) before considering a default change.

**Build output:** [Native generation](../BLOOD.md#build-and-replay-the-turn-table) now produces 62 checked decisions in `.artifacts/dream/turn.table`. The [paired file comparison](verify/pi-blood/table/README.md) includes loading the file and checking its source digest in cold trials. On the Mac, all eight workloads met both limits, with at most 5.8% more p95 warm turn time and 4.5% more p95 peak memory. In a separate four-way check, seven passed and text was inconclusive.

**Second host:** the [Intel NUC](verify/pi-blood/table/nuc/README.md) built the same file on native Linux x64 and reproduced the frozen export. Seven of eight workloads met both limits. Text latency was inconclusive. All eight memory comparisons passed after fixing the Linux sampler. Keep Pi as the default and profile text-only overhead next.

[recover.blood](../packages/agent/blood/recover.blood) compares file and receipt digests on explicit resume. It never requests another write on resume. [Twelve scenarios](verify/pi-blood/recovery-final.log) matched three reference paths on outcomes, events, bytes and write counts. Starting a process per decision cost time: median 19.70 ms versus 12.29 ms for a single native plan. The journal is a test fixture, not live session storage.

The [Blood lexer](../compiler/bootstrap/lexer.blood) matched Rust on 7,212 tokens from 16 files and 25 additional edge cases, including Unicode whitespace. Run `compiler/scripts/verify` for the differential gate. The production compiler still uses Rust.

## Guarded session comparison

The [session run](verify/pi-blood/hunt-final.log) rotates a single export-count query across three in-memory Pi paths, with one warmup and 30 measured calls each. All three need to return 64. Native Hunt pipes a scoped snapshot directly to the executables. The VM and JavaScript reference paths use Pi's Bash wrappers. This measures the whole tool route, not language speed. It excludes launch, provider calls and model decisions. No external judge has scored task completion.

| Tool route | Median | p95 | Correct |
| --- | ---: | ---: | ---: |
| Native Hunt | 8.56 ms | 8.84 ms | 30/30 |
| Blood VM with wrappers | 8.60 ms | 8.86 ms | 30/30 |
| Pi Code Mode with wrappers | 19.37 ms | 21.09 ms | 30/30 |

Hunt took 56% less time at the median than the JavaScript route. It tied the VM in practical terms. Do not extrapolate to a full coding task.

## Native Blood bootstrap

The [tool probe](verify/pi-blood/tool-probe.json) reproduces the local symbol and hash inventory for five shipped applications. It does not recover an official compiler. The bootstrap uses our own checked byte-range `str.slice` operation, not a claim about upstream syntax. Rust still builds the two trusted Blood programs. The query itself never becomes executable code.

The Blood compiler for Dream accepts a single search, then filters or line counts on the latest binding. Calls can nest in a binding, a print or either branch. A final print may branch on whether the latest binding is empty. The [expanded tests](verify/pi-blood/native-expanded.log) matched 22 answers and 46 logical requests against VM replay. It rejects escaped literals, multiple files, arbitrary transformations and references to older results. There is no automatic fallback.

The `D1` format uses one record per line. The file name and search (`S`) precede filters (`F`) and counts (`C`). `B` starts the empty arm and `E` starts the other arm. Each path ends with an optional literal (`L`) and print (`P`) or println (`N`). The scheduler checks both arms, the file grant, tool grants and the 32-call ceiling before returning a request. The host supplies the original budget and the complete trace of empty or nonempty results on every decision. This trace is internal state, not a durable receipt or proof of an effect.

The [offline test host](../scripts/verify-native-dream.py) pipes synthetic snapshots to native tools instead of opening query paths. It compares logical requests and answers with the reference VM using the recorded replies. It starts a scheduler process for each decision. This tests semantics, not production latency or filesystem confinement.

The [native run](verify/pi-blood/native-dream.log) matched 14 answers and 26 logical requests. It rejected 13 invalid sources and 11 invalid plans or host states, accepted 32 calls and refused a 33rd. Median time was 11.84 ms per query across mixed fixtures, including process launches. The [bootstrap checks](verify/pi-blood/native-compiler.log) passed 27 tests. Neither run is an independent comparison with Pi.

```sh
(cd compiler && cargo build --release --offline)
PATH="$(dirname "$(rustup which rustc)"):$PATH" python3 scripts/verify-native-dream.py
```

## Compiler-generated plans

The experimental `bloodc emit-plan` accepts one `main` with immutable bindings, literal single-file `search`, piped `matches`, `fields` limited to `END {print NR}`, and one final `print` or `println` per path. An optional final `if hits.len() == 0` selects two output branches. The compiler checks Blood types and effects and caps the whole graph at 32 calls. It emits data, never a native binary for the supplied program. The host checks file names against a grant set. Real filesystem confinement, including symlinks, remains the responsibility of the dispatch host. Only synthetic workspaces were tested.

Build the compiler in `compiler/` in release mode, then run these commands from the Bloodborne checkout root:

```sh
compiler/target/release/bloodc emit-plan packages/agent/blood/count-exports.blood
node scripts/verify-dream-graph.mjs
node scripts/compare-dream.mjs
```

Set `DREAM_BLOODC` to another absolute trusted build path if needed. The installed compiler was not replaced. [Compiler verification](verify/pi-blood/graph-compiler.log) and [graph rejection checks](verify/pi-blood/graph-controls.log) passed. The [comparison](verify/pi-blood/dream-graph.log) used the same compiler for both paths, with the VM repeating the query in Blood and the graph host repeating it in JavaScript.

| 16 inputs per batch, 30 batches per path | Median | p95 |
| --- | ---: | ---: |
| Reused graph | 36.84 ms | 37.78 ms |
| Compile, validate and run once per batch | 38.13 ms | 40.38 ms |
| One VM per batch | 38.90 ms | 40.17 ms |
| One VM per input | 58.62 ms | 60.57 ms |

All four paths matched 480 answers and 840 native calls each. Including compilation, the graph saved 0.77 ms at the median but took 0.21 ms longer at p95 than the shared VM. This supports feasibility, not a general speed advantage.

## Earlier hand-written search comparison

The original runner rotated three paths over 30 measured batches after warmup. Each batch searches 16 synthetic files with 0, 1, 8 or 64 matching lines. All paths use the same 16 native `bgrep` calls and 12 `bawk` calls. The judge compares the arguments, piped data, order and answers. Each path passed 480 answers and 840 calls.

| Execution path | Median per batch | p95 per batch |
| --- | ---: | ---: |
| Direct host branch, no Blood VM | 36.82 ms | 38.31 ms |
| One Blood VM for all 16 inputs | 38.58 ms | 40.01 ms |
| Fresh Blood VM per input | 57.98 ms | 59.68 ms |

Direct execution saved 1.76 ms per batch versus one shared VM. Most of the larger gap came from repeatedly launching the VM. The direct branch is JavaScript in the benchmark host, not native Blood or a compiler. The shared VM stays alive for one batch, not across sessions. These numbers include tool subprocesses but exclude model calls, plan compilation and durable storage.

## Local comparison, 2026-12-12

| Path | Workflow median / p95, ms | Cold wall median / p95, ms | Median host peak KiB |
| --- | ---: | ---: | ---: |
| New `bloodc run` per decision | 19.99 / 21.44 | 113.49 / 122.37 | 88496 |
| One `bloodc run` for the whole plan | 12.14 / 12.49 | 104.74 / 107.14 | 88464 |
| One native plan producer | 12.22 / 13.04 | 105.76 / 108.11 | 88560 |

Each path passed ten scenarios. Timings cover uninterrupted edits only, with one warmup and 20 measured runs per path in rotating order. Workflow time includes plan generation, validation and tool work. Cold wall time also includes starting Node and loading the tool. Host memory excludes compiler and producer subprocesses. The native build took 497.49 ms separately. These are local process costs, not a language speed comparison.

From the checkout after the [offline build](../BLOOD.md#build-and-verify-without-a-pi-profile), run `PATH="$(dirname "$(rustup which rustc)"):$PATH" node scripts/verify-dream.mjs`. Only the checked-in trusted policy is compiled natively.

See the [Hunt Mode contract](HUNT-MODE.md), [execution plan](EXECUTION.md) and [comparison with Pi](PI-IN-BLOOD.md).
