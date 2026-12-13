# Bloodborne execution plan | 2026-12-12

**Decision:** build in this Pi fork now. Use the local experimental compiler to prove decisions, not to predict official Blood. The first release candidate is an offline agent that can edit a file, survive cancellation and resume without damaging unrelated work. It is not a new default, a public release or a claim of native completion.

This is the work order for [PI-IN-BLOOD.md](PI-IN-BLOOD.md), which defines the experiments and scoring rules. This order takes precedence on timing: a second machine blocks portability claims, not local development. Official compiler availability opens a comparison, not a forced rewrite. Preserve Pi's [license and attribution](../LICENSE).

## What is real today

* **Available:** the working tree on `blood`, Pi v1.9.1 base `85d8aa1`, [isolated setup](../BLOOD.md), faux provider, experimental `~/Code/projects/bloodc`, [116 prior passing reference tests](PI-IN-BLOOD.md#two-standards-of-success) and a [reproduced edit defect](verify/astra-fuzzy-reproduction.log). The working tree contains features absent from the commit. The compiler checkout has no initial commit.
* **Verified today:** [four byte-offset cases](verify/toolchain-preflight.md) agree in the experimental interpreter and native executable. Native compilation required a process-local compiler path. This is a smoke test, not compatibility evidence for official Blood.
* **Missing:** an evaluated official compiler and license, independent sealed tasks, second host and authorized inference budget. The [upstream announcement](https://blood-lang.org/index.md) says “next week,” not a fixed date or an API guarantee. None of those dependencies blocks the first source test.

## Critical path: first five working days

Timeboxes are planning targets for one implementer. Exit tests, not the calendar, unlock the next step. If a gate fails, keep the failing fixture, fix the earliest discrepancy and move the schedule. Do not start a second rewrite to avoid the failure.

| When | Ticket and owner | Deliverable and independent exit test |
| --- | --- | --- |
| Day 1 | E0, evaluator | Freeze the working reference locally. Record commit, scoped source and untracked integration digests, installed tool versions, compiler, provider-data manifest digest and test selections. Keep credentials and user profiles out. Rerun the [12 reference files](verify/toolchain-preflight.md#reference-suite) and isolated verifier. Require 116 passing reference tests and nine isolated checks including zero shell starts on denial. Preserve the reference even when the candidate changes. |
| Day 1 | E1, editor | Add one failing source regression in [tools.test.ts](../packages/coding-agent/test/tools.test.ts#L1743). Run the real edit tool on `const title = "Ａ", unit = "m²";` in a temporary file. Request `"A"` to `"New"`. Check preview, independently applied patch and disk bytes against the hand-written expected file. Exact ASCII control must pass. If source already passes, identify build drift before changing code. |
| Day 2 | E2, editor | Implement the host-only control in [edit-diff.ts](../packages/coding-agent/src/core/tools/edit-diff.ts#L343) and [edit.ts](../packages/coding-agent/src/core/tools/edit.ts#L188). Match normalized text, map back to original bytes and splice only unique ranges. Share the plan between preview and execution. Preserve BOM, mixed line endings, whitespace and unrelated normalized characters. Reject stale or ambiguous targets without writing. Require E1 green and a deliberately widened replacement detected. |
| Day 3 | E3, Blood runtime | Implement `packages/agent/blood/spans.blood` against the contract below. Compare the host-only fix with the Blood-checked path on identical inputs. Require every development vector to match its independently defined result, including malformed frames. No file access from the decision program. Record overhead and distinguish the host fix from the validator's contribution. |
| Day 4 | E4, agent core | Implement `packages/agent/blood/turn.blood` in observation mode using [the loop cases](PI-IN-BLOOD.md#loop-experiment-after-the-edit-milestone). Replay each decision without a second provider request, tool dispatch or queue read. Then run a test-only Blood-driven turn. A truncated pair must produce two error results and zero handler invocations. Force a wrong decision and prove the comparator fails. |
| Day 5 | E5, integration | Run one offline session: precise edit, cancel during a second write, wait for settlement, explicit resume, verify the resulting file, then change it and invalidate the old check. Capture file bytes, effect counts and next provider request separately. Require no automatic continuation on cancel, no duplicate edit and no stale success. Demonstrate the same path without cancellation. Do not claim restart recovery yet. |

**Parallel lane:** before E2, an evaluator who does not implement the fix seals the 120 editing fixtures, expected spans and grading logic outside the workspace. Until available, run disclosed development cases and mark independent validation pending. No tuning on sealed failures. A new evaluator set is needed after disclosure.

## Hunt Mode is on the critical path

Follow the [Hunt Mode execution contract](HUNT-MODE.md) alongside E0 through E5. Extend E0 with CM0's 250 reference tests. E1 through E3 must exercise the edit through a guarded nested call as well as directly. E4 owns the first deterministic replay experiment. E5 must demonstrate an interrupted multi-tool program, not just a resumed chat. If replay is not safe, mark that milestone blocked. Do not expand the experimental Blood allowlist to make the demo pass.

## The compiler boundary

Keep one behavioral contract, not two agent implementations. Proposed paths are work items, not existing features.

* `packages/agent/blood/contracts/`: versioned examples, input limits, expected decisions and invalid cases. The editor supplies original byte length and ordered half-open byte ranges `[start,end)`. Require a nonempty bounded list, `start < end <= length`, no overlap, checked integers and no trailing fields. Adjacent spans are valid. The host proves UTF-8 boundaries, mapping uniqueness, current snapshot and permission. Offsets alone cannot prove those facts.
* `packages/agent/blood/`: trusted pure decisions only. The turn contract carries phase, stop reason, counts, termination flags and queue observations, not prompts. The host validates every returned decision against the active phase. Reject malformed output, traps and timeouts before dispatch. Never fall back to a more privileged engine on failure.
* `scripts/blood/`: build and replay adapters. Choose the compiler explicitly at build time. Capture identity, input vector, expected result, observed result and exit status. Compare typed fields, not serialized object strings. Compile once per build, not per token. The existing model-facing VM keeps its limits and independent permission checks.
* `artifacts/verify/pi-blood/<run>/`: scoped manifest, first divergent trace, negative controls, timing and pass/fail/blocked report. Keep only synthetic data. The first automation deliverable is one offline command that fails on missing required evidence and runs in a disposable profile. Do not register it globally.

**Experimental compiler budget:** at most half a day per blocker before release evaluation. Only fix a demonstrated correctness or safety failure with a regression in `bloodc`. Otherwise leave the unsupported operation in a named host adapter, report it as non-Blood and continue. No speculative standard library, package manager, networking stack or compiler fork.

## When official Blood becomes available

| Trigger | Action | Decision |
| --- | --- | --- |
| Release announced | Check publisher, license, supported target, integrity information and actual docs. Record release identity. Do not install globally, run an unverified installer or assume source rights. | If unavailable, unverifiable or unsuitable, record the blocker and keep the experimental lane. |
| Verified toolchain available | Within one working day, use an isolated toolchain directory. Run the four preflight inputs, plus invalid offsets, overflow, UTF-8 boundaries, deterministic output, effect restrictions and failure propagation. Port the span validator first. | Classify each case as unchanged, syntax port, host adapter, semantic mismatch or unsupported. Missing cases are not passes. |
| First component passes | Replay identical vectors through both compilers and the independent oracle. Compare preview, patch, final bytes and effects. Repeat for turn decisions, then recovery. Document source differences; never weaken a fixture just to compile. | Promote per component only with zero unexplained differences, all negative controls detected and the performance gate met. A compile success alone is insufficient. |
| Candidate regression | Select the last verified build for the next session. Preserve journals and reconcile uncertain effects before resuming. | No hot swap or automatic retry of mutations. Keep experimental builds reproducible until rollback is rehearsed. Do not remove the experimental VM because the official compiler can build trusted code. |

If the release lands mid-ticket, finish the current red/green pair first. If it is late, continue the decision tests and recovery work. Reassess compiler investment after five more working days, not after every announcement.

## After the demonstration

1. **Prove recovery across process loss.** Add a private intent and settlement journal only now. Run the [960 fault trials and 100 controls](PI-IN-BLOOD.md#kill-the-design-if-it-only-learns-to-stop). Require at least 456 of 480 unchanged trials completed after one explicit resume, no unexpected prompts on controls and zero safety violations. A competing writer is not permission to undo their work.
2. **Prove editing quality.** The sealed judge must accept 90/90 valid edits and reject 30/30 unsafe edits, with zero unintended bytes. Do not call a safe refusal a completed task. Block promotion, not independent development, while the judge is missing.
3. **Complete the native agent.** Follow [stages 2 through 5](PI-IN-BLOOD.md#migration-sequence): loop, sessions and tools, native headless provider, then terminal and extensions. Keep a dependency ledger. Prove print, JSON, RPC and interactive operation without Node on a second host before claiming native parity.
4. **Decide whether it is better.** Run the [paired 100-task protocol](PI-IN-BLOOD.md#does-it-actually-code-better) only with an approved budget. Keep the original matcher constant for the recovery comparison and test the combined build on a fresh set. Require at least ten additional interrupted solves, at most one net uninterrupted loss, a positive lower bound on the paired 95% interval, no increase in tokens per solve and zero safety violations. An inconclusive result keeps the existing default.

## Operating rules

After code changes run `npm run check`, affected package tests and `node scripts/verify-blood.mjs` from the isolated setup. For compiler changes run its `scripts/verify`. Run `./test.sh` before promotion. No live provider calls in the suite. On each green ticket, update `artifacts/LATEST` with the evidence path, next ticket and blockers. No publishing, profile migration, default switch or destructive cleanup without approval.

**Start here:** E0 and E1. The first review should show one red source test, a passing ASCII control and the exact unrelated bytes Pi changed. No product code has been changed by this plan.
