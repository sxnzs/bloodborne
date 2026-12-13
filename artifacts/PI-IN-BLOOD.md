# Bloodborne: finish more coding tasks correctly, even after interruption

Proposed 2026-12-12 for the existing `blood` branch. Target the Pi v1.9.1 coding agent, not every app in the monorepo. Keep `pi` untouched. Build and test inside Bloodborne, not in a second fork.

**Goal beyond the rewrite:** when a developer returns after an interruption, Bloodborne can tell them what actually changed, what is still uncertain and which checks cover the current code. It should finish more tasks than the existing fork with the same model and budget. Native Blood is the implementation goal, not the quality metric.

**First milestone: change the title without changing the units.** GPT-6.3 Astra challenged the assumption that Pi's output is always the right answer. [The local compiled edit functions reproduced this counterexample](verify/astra-fuzzy-reproduction.log):

```text
Input:     const title = "Ａ", unit = "m²";
Request:   replace "A" with "New"
Pi result: const title = "New", unit = "m2";
Required:  const title = "New", unit = "m²";
```

The full-width letter triggers fuzzy matching. [The matcher](../packages/coding-agent/src/core/tools/edit-diff.ts#L359) normalizes the line, then [writes back the entire touched line](../packages/coding-agent/src/core/tools/edit-diff.ts#L200). An exact ASCII match preserves the unit. This two-case reproduction used the built functions in memory, not a live model or a file write. The [existing test](../packages/coding-agent/test/tools.test.ts#L1743) protects untouched lines. Protect untouched bytes **on the edited line** too.

**Second milestone: an edit that reports cancellation but changes the file.** In [Pi's existing test](../packages/coding-agent/test/file-mutation-queue.test.ts#L221), the user cancels while `alpha` is becoming `ALPHA`. The first call rejects with `Operation aborted`. A second edit changes `beta` to `BETA`. The file ends up containing **both** edits. The queue correctly waited for the write. But if the agent equates cancellation with no effect, its next decision is wrong. This is a reproduced boundary condition, not evidence that Pi actually retries the edit.

The inverse happens too. A truncated response can emit two tool start events while neither handler runs. Test both cases together. A transcript is not proof of execution.

## Two standards of success

**Depth: measure real effects.** On 2026-12-12, Node v26.15.0, the current fork passed 116 tests across 12 files: [40 loop](verify/astra-loop-baseline.log), [63 session](verify/astra-session-baseline.log), [5 historical regressions](verify/astra-regressions-baseline.log) and [8 mutation](verify/astra-mutations-baseline.log). This measures the reference only. Neither the Blood agent nor an improvement in task success has been measured.

**Altitude: make every candidate prove itself.** Build one offline comparison runner before porting the rest of the loop. For each change it runs the frozen reference and candidate in separate disposable workspaces, checks traces against final files and independent tests, and reports the first divergence. A missing judge, lost trace, timeout or skipped required test is not a pass. Keep the default unchanged on failure.

### 1. Make the first Blood component earn its place

Start in the existing `edit` path, before any loop migration. Add a red source-level regression alongside `tools.test.ts` using the actual edit tool, preview, written bytes and independently reapplied patch. The compiled reproduction above is a lead, not the source test. Keep the exact-match path. Do not modify the sibling Durable package as part of this experiment.

* Search a normalized view only when needed. Map candidate boundaries back to the original bytes. Reject an ambiguous match, a boundary inside an expanded character, overlapping edits or a changed input snapshot. Return a small actionable mismatch, not the entire file. Never substitute normalized text outside the target.
* Initially let the trusted host handle Unicode mapping and file access. Blood accepts bounded candidate offsets and lengths, validates a sorted non-overlapping edit plan and returns the original spans to splice. Never mix UTF-16 indices with UTF-8 offsets. Host validation remains mandatory. Use one plan for preview and execution. Verify the resulting bytes independently. Move mapping to Blood only after equivalent Unicode tests exist.
* Freeze 120 unseen fixtures from an independent author: 20 each for compatibility characters, combining marks, mixed line endings, trailing whitespace, repeated blocks and multiple edits. Per family include 15 uniquely resolvable tasks and 5 unsafe or ambiguous ones. Judge with premarked original byte ranges and expected final bytes, not the candidate's own mapping. Require **90/90 correct completions, 30/30 safe rejections, zero collateral bytes and exact preview-to-disk agreement**. A blanket refusal fails. Include a deliberately widened replacement to prove the judge detects it.
* Compare the original, the same fix entirely in the host, and the host plus Blood validator. Attribute any quality gain to the matching rule, not the language. If the Blood boundary adds cost without enforcing an invariant, move it rather than shipping a redundant subprocess.

### 2. Resume from the resulting file, not a status string

1. **Observe without changing behavior.** At the trusted host, distinguish a requested call, permission decision, actual dispatch, settled result and observed file state. Give each effect a stable identity scoped to session, branch and turn. Record intent before dispatch and outcome after settlement in a private local journal. Never store raw commands, credentials or file contents there. If recording fails before dispatch, do not start the mutation.
2. **Let Blood decide on facts.** Pass bounded facts to a pure Blood function. It returns `not_started`, `observed_applied`, `conflict` or `unknown`, separately from whether the user cancelled. Only the host can grant access or perform work. Wait for in-flight work to settle and check the target under the existing mutation queue before releasing it. An exact match proves current contents, not who wrote them. On restart recheck the current target; an absent result never proves nothing happened.
3. **Make the next turn better.** For an interrupted edit, show “Cancelled. The edit is present. Tests have not run.” On explicit resume, include that fact before the next model request. Re-read and replan on conflict. For an opaque action with uncertain completion, stop and ask for reconciliation. Never automatically retry it. Cancellation itself must not start a new turn. Do not revert another writer's changes.
4. **Make verification expire.** Bind check results to the tested workspace snapshot, command, environment and outcome, not the model's wording. Include untracked inputs. Invalidate on relevant changes, incomplete coverage, changes during the check or unknown dependencies. Label an old result as historical. Never claim every test passed when only a named subset ran.

### Kill the design if it only learns to stop

Use barriers, not sleeps. Run 6 interruption points (before dispatch, during a write, after settlement before recording, after recording before delivery, during a check, after a check) × 2 operations (edit and write) × 2 disturbances (unchanged or a competing edit) × 2 recovery paths (cancel then resume or process loss then restart) = **48 scenarios**. Run 20 seeded schedules each, **960 trials**. Inject faults through the test host, not the candidate. Include a separate opaque-action counter and denied and truncated calls. Keep historical issue tests unchanged.

* The judge reads files, child-process counts, a test-owned effect log and the next provider request. It does not trust the candidate journal. Require zero unauthorized starts, duplicate mutations, lost competing edits in the controlled recovery interval, stale green claims or silently dropped user instructions. These tests do not establish atomicity against arbitrary external writers.
* On the 24 unchanged scenarios, require at least 95% successful completion after explicit resume, without a second human decision. A safe refusal still counts as incomplete. Score conflicts separately: preserve external edits, disclose uncertainty and do not auto-replay. Include 100 uninterrupted control tasks with no spurious recovery prompts.
* Remove the settlement observation, force one duplicate action and reuse one stale check in separate negative controls. Each must turn the judge red. If the baseline already meets these goals, keep the tests and drop any new mechanism that adds no measured value.

### Does it actually code better?

Freeze three builds: **A** current Bloodborne including local integrations, **B** Blood decisions with Pi behavior, **C** B plus safe resume. A versus B isolates the port. B versus C isolates the intervention. Compare C directly with A before promotion. Record source snapshots, compiler and binary digests, hardware, fixtures and budget before opening results.

Use independent repository maintainers' tests from 100 previously unseen, locally reproducible bug fixes, distinct from the 116 development checks. A separate evaluator selects and seals tasks by repository and issue family before tuning. Exclude fixes visible in the task checkout. Confirm each hidden regression fails before and passes after the maintainer fix. Freeze exclusions before running; make grading files inaccessible to the agent. Use 50 uninterrupted tasks and 50 interrupted after the first mutation, with one scripted resume. No mutation means no interruption credit. Report each stratum.

Pin model revision, sampling settings, instructions, available tools, permissions, starting tree and limits per task: 20 minutes, 40 model requests and 100,000 total input plus output tokens, whichever comes first. Randomize engine order. Charge retries and recovery. Run hidden tests and existing regressions from a fresh checkout with only the submitted patch. A task passes only if both pass, the requested change survives and no prohibited operation occurred. Count timeouts and refusals as failures. Never use a model's self-rating.

**Proposed win:** C solves at least 10 more interrupted tasks out of 50 than A, loses at most one net uninterrupted solve, and the paired 95% confidence interval for the overall solve-rate difference excludes zero in C's favor. Resample paired tasks by repository, report wins, losses, ties and total tokens per solved task including failed attempts. Require no increase in tokens per solve and zero safety violations. If underpowered, report inconclusive, not a win. Retire opened tasks from future holdouts. Do not tune on them.

**Access:** the checkout, synthetic tools, faux provider and subset compiler are available now. The sealed corpus, independent evaluator, second host and approved inference budget are not established. Start with offline fault testing. No paid evaluation, production profile changes or release until separately authorized.

## Starting point and finish line

[BLOOD.md](../BLOOD.md) describes the existing bounded VM, five guarded tools and launcher. Blood is currently a tool the model can call. The rewrite makes trusted Blood code decide what the agent does next. Model-written Blood must never inherit the agent's permissions.

[HANDOFF.md](../HANDOFF.md) recommended keeping the TypeScript loop. Its 168 executions measured tool pipelines, not agent turns. Reopen that decision as an experiment, not a speed claim. Keep the existing default until comparison and rollback gates pass. Record the local working tree as well as commit `85d8aa1`: the fork's integrations are not all in that commit.

**Done means** a standalone `bloodborne` can run interactive, print, JSON and RPC sessions without Node or the TypeScript loop. Blood owns turn decisions, request construction, stream interpretation, tool scheduling, session semantics, command handling and terminal rendering. List every remaining native dependency and its responsibilities. A Rust bootstrap compiler, OS bindings or optional JavaScript extension process are not Blood. Report a mixed implementation as such until those exceptions are eliminated or explicitly accepted. Do not count generated JavaScript as native completion.

## What to take from the website port

Reference: `~/Code/artifacts/blood-lang-reverse-20261211/blood/`. Keep the capture read-only. No runtime dependencies on that path.

| Website evidence | Transfer to Bloodborne |
| --- | --- |
| `src/serve.blood:1`, `host/gate.rs` | A pure decision program returns a small, closed set of choices. A trusted host checks and performs them. Do not copy HTTP handling or launch a process per token. |
| `src/index.blood`, `src/gen.blood` | Generate stable event tags and allowed responses from one versioned contract. Resolve dynamic tools against the live registry, never a static permission list. |
| `src/check.blood:1`, `verify/results.txt` | Compare independent observations. Include deliberately wrong inputs that must fail. The site's 315 checks are not agent coverage. |
| `src/splice.blood`, `src/sha256.blood` | Test literal `$&`, quotes, newlines and Unicode through prompt and transcript round trips. Use hashes only for fixture integrity, not equality of agent states or authorization. |

## Loop experiment after the edit milestone

1. **Capture the reference.** Use [agent-loop.test.ts](../packages/agent/test/agent-loop.test.ts) for core cases and [the suite harness](../packages/coding-agent/test/suite/harness.ts) with the faux provider for end-to-end cases. Use a temporary profile and workspace, no personal sessions or live keys. Record typed events, queue reads, provider request contents, hook order, tool starts, results and terminal status. Normalize only generated IDs and clocks, preserving ID relationships. Assert causal order for parallel events rather than incidental timing.
2. **Write `packages/agent/blood/turn.blood`.** Start with two pure decisions from [agent-loop.ts](../packages/agent/src/agent-loop.ts#L254): classify the completed response before dispatch, then select the next step after `finishTurn`. Feed only bounded tags, counts and flags, never prompts or command text. Use a versioned, fixed-field input. Reject unknown tags, overflow, trailing data and impossible combinations. Return one validated decision. Keep queues lazy: requesting a queue read is a distinct step, not permission to drain both queues.
3. **Compare without executing twice.** Build the trusted source once using the local `bloodc` JavaScript target for in-process tests; replay the same vectors against the VM and native build. TypeScript alone performs effects during comparison. A mismatch records the first differing event and fails the test. No shadow provider requests, queue consumption, tool executions or writes.
4. **Make it drive one offline run.** In a test-only engine selection, let Blood control both decisions. Require a successful read, a denied action, a truncated batch and a clean final response. Mutate a verdict and prove the comparator catches it. Save traces and backend versions under `artifacts/verify/pi-blood/`.
5. **Test the improvement before porting the entire loop.** Repeat the aborted edit above with a fake provider, a real temporary file and an explicit resume. Compare the next request with disk state. Implement the smallest observation that corrects the next action. Add persistence only for the restart cases. Keep intentional changes in C separate from B's parity checks.

| Case | Required observation from the checked-out loop |
| --- | --- |
| Error or abort with calls | Finish the turn and end the agent. No tool starts or queue reads. |
| Length stop with calls | Pi emits `tool_execution_start` even for skipped calls (`agent-loop.ts:488`). Expect one start event and one failed result per call, but zero invocations of the tool handler. Compare the next request too. |
| Mixed termination flags | A nonempty batch terminates only if every finalized result requests it. |
| Explicit end with messages waiting | End before draining steering or follow-up. |
| Steering during a batch | Finish the batch, then deliver steering before another request. |
| Follow-up plus explicit continuation | Consume follow-up first. No duplicate context-only request. |
| Empty queues and no pending tools | Stop unless an explicit continuation requests another turn. |

## Migration sequence

Each row ends in a runnable checkpoint. Do not start by writing a web framework, adding WASM or replacing every provider.

| Stage | Work and ownership | Exit test |
| --- | --- | --- |
| 0. Baseline | Preserve the isolated build, six external binaries and matching provider data. Close the second-host check in `artifacts/LATEST`. Inventory modes, providers, extensions and profile dependencies as required, optional or blocked. | Clean offline run on both hosts, or mark portability blocked. Both denial checks start zero shells. |
| 1a. Precise edits | Reproduce the title case in source. Ship only to the isolated candidate. | Independent byte fixtures pass. Keep this change separate from the loop comparison. |
| 1b. Decisions and recovery | Run the loop experiment with the original matcher in A, B and C to isolate recovery. | B matches the reference across all three targets. Invalid frames fail closed. C passes the fault and control gates before expansion. |
| 2. Entire loop | Move start, continue, preparation, mid-preparation steering, stream lifecycle, tool changes, sequential and parallel batches, hook sequencing and cancellation from `packages/agent/src/` into Blood. Keep provider and tool execution in existing adapters. | Offline multi-turn print session driven by Blood. Reverse tool completion order, interrupt each phase and reject late events. No missing or duplicate results. |
| 3. Sessions and tools | Port session tree navigation, resume, fork, compaction, context assembly and tool argument handling from `packages/coding-agent/src/core/`. Keep the existing nested guards authoritative until equivalent checks are proven. | Resume synthetic branches in both directions. Recover a partial final record without corrupting history. Exercise read, edit, write, shell and the five Blood wrappers in disposable directories. Denial starts no forbidden operation. |
| 4. Native headless agent | Replace the TypeScript host incrementally. Start with a local scripted streaming endpoint, then one provider selected from the inventory. Port serialization, stream decoding, usage, retry rules and errors. Add print, JSON and RPC before the terminal. | Run a packaged binary with Node absent. Split Unicode and tool arguments across chunks, disconnect mid-stream, cancel, retry and restart. No duplicate side effects. Real provider checks require separate approval. |
| 5. Interactive Pi | Port `packages/tui` and interactive mode: input, configurable keys, editor, rendering, resize, themes, skills, prompts and commands. Expand provider coverage. Port required extensions to Blood; isolate optional JavaScript compatibility outside the core. | Scripted terminal traces match for paste, wide characters, resize, streaming, interrupt and terminal restoration. Publish a local parity matrix with every missing feature named. |
| 6. Cutover | Run both engines against the same offline corpus. Audit dependencies, profile migration, packaging and restore procedure. Keep the previous launcher available. | All required rows pass, second host verified, rollback rehearsed, owner approves changing the default. No silent loss of extensions or session data. |

## Compiler and trust boundaries

Use [compiler](../compiler) for the experimental compiler. It is an independent subset, not the official toolchain. Add a feature only with a failing agent example and equivalent backend tests.

* **Stage 2:** prove bounded records, tagged decisions, collections and long-lived state. Measure a persistent worker against the in-process reference. Do not send full history across the boundary for every delta.
* **Stages 3 and 4:** add byte buffers, incremental JSON parsing, file and process capabilities, cancellation, clocks and transport bindings as needed. Keep TLS and credential handling in trusted platform services. Do not expose those capabilities to the existing model-facing VM. Never pass private data to Blood Kit or log secrets in traces.
* **Stage 5:** add terminal input, resize and signal support. Keep a restoration path independent of a crashing renderer.

The host owns opaque request IDs and validates the engine response against the current phase, registry, active permissions and cancellation state. Keep the existing VM limits for model-written programs. A malformed decision, timeout or crash stops the run. Never automatically replay a write, shell command or provider call after uncertain completion. Switch engines only between runs; reconcile unfinished effects first. Use separate profiles until backup and restore have been tested on copies.

## Evidence and promotion rules

* After code changes run `npm run check`, the affected package tests and `node scripts/verify-blood.mjs` using the isolated build in `BLOOD.md`. For compiler changes also run `bloodc`'s `scripts/verify`. Use `./test.sh` for the offline package suite before promotion. Follow `.pi/skills/interactive-testing.md` for terminal checks.
* Benchmark cold startup, first visible output, per-turn overhead, peak memory, cancellation delay and process count. Use identical scripted streams, fixed tool delays and matching outputs. Separate provider wait from local work. Rotate engine order and report median and p95 over at least 100 measured runs per workload, with cold and warm results separate.
* Proposed gate: zero unexplained behavioral differences, zero guard regressions and no more than 10% deterioration in p95 local turn overhead or peak memory against the fork. If the threshold fails, keep the old default and profile the slow path. Do not claim speedups from tool-call timings.
* First review artifact: the failing title test, exact preview and disk bytes after repair, a negative control and the measured cost of the Blood validator. Next: paired traces for the aborted edit and truncated batch. Before promotion rerun the same outcome gates on the combined candidate against A on a fresh sealed set. Do not claim the agent is better from isolated component scores.
