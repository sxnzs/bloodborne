# Hunt Mode: resume the program, not just the conversation

**Hunt Mode** is the scripting interface. **Dream** is the internal name for its planned runtime, not another tool. Keep Pi Code Mode as the reference and Blood as the target language. Evaluate [Psychoscript](https://github.com/anomalyco/psychoscript/blob/003d174da7cb8717bf0995e1a05637c4141df43b/README.md) as a backend for Dream. Keep upstream names and attribution intact.

**Why a VM?** A small interpreter can count instructions even when a script never calls a tool, and can capture execution state at a safe point. It cannot tell whether an interrupted write landed. The host owns permissions, resource isolation and effect receipts. Keep trusted tools native. For bounded workflows, compare a checked step plan that checkpoints between calls. Prefer it if it covers the same programs and passes the same interruption and resource tests at lower cost. Do not run model-generated native binaries directly.

## The first demonstration

The user asks to rename a title without changing units. One program finds candidate files, selects the unique match, previews the byte-preserving edit, requests permission, applies it and checks the result. Stop the host after the write lands but before the script receives its result. Resume explicitly in a fresh process.

**Pass:** one actual write, `m²` unchanged, the check runs on the final bytes, and the model gets a compact outcome rather than every search hit. No second model request to reconstruct the program. If a competing edit intervenes, preserve it and report a conflict instead. If completion cannot be established, report uncertainty. Neither case permits a blind retry.

Run the full demonstration first with synthetic tools in the existing Pi harness, then real files in a disposable workspace. The current Blood tool only permits five search and data tools. Demonstrate its read-only half independently. Do not call the full flow Blood-native until a confined Blood backend passes the same test.

## What already exists

* [Pi Code Mode](../packages/codemode/README.md#deterministic-runs) already supports deterministic re-execution with fixed time, randomness, ordered results and a runtime fingerprint. [The coding-agent path](../packages/coding-agent/src/extensions/codemode/execute.ts#L645) currently calls `sandbox.execute`, reads branch-local values and commits store writes on success. Persisted values are not a suspended program.
* [Blood's bridge](../packages/coding-agent/src/extensions/codemode/blood.ts#L57) runs `pi-vm` in a child process. Its sequential request/response frames are not resumable snapshots. Keep its capability preflight, independent host checks, nested permission hooks, truncation failures and [resource limits](../BLOOD.md).
* Reference tests run 2026-12-12: [221 sandbox, deterministic and worker tests](verify/codemode-runtime-20261212.log) plus [29 agent integration tests](verify/codemode-reference-20261212.log). These 250 passes do not test the proposed recovery feature. [Existing timing data](verify/blood-benchmark.log) covers hand-written pipelines, not autonomous task completion.

## Mechanisms to borrow

| Dream mechanism | Bloodborne rule | Failure test |
| --- | --- | --- |
| Explicit host functions | The program sees only approved capabilities. Discovery is filtered, not authorization. Check the current tool, arguments, workspace and permission hooks at dispatch. No ambient file, process, network, timer or model access. | Revoke a tool between pause and resume. No handler starts or saved result is disclosed under revoked access. |
| Stable call keys | Host assigns a run ID and call ordinal. Bind each to branch, tool version and original typed arguments. Track dispatch order separately from delivery order. | Force parallel calls to finish backwards. A changed argument, missing result or duplicate delivery stops replay before new work. |
| Idempotent calls and durable jobs | Separate repeatable work, work that can be reattached by a trusted job ID, and opaque work. Default to opaque. A key alone cannot guarantee exactly-once execution. | Crash after dispatch and before receipt. Reattach without starting twice, or stop for reconciliation. |
| Build-checked snapshots | First use Pi's existing deterministic runner plus a host-owned log. Later compare real VM snapshots for long runs. Neither may carry a permission grant. | Reject corrupted, oversized, stale, wrong-build or wrong-branch state. Do not automatically restart the script from scratch. |
| Explicit limits and observation | Count active execution, calls, output, saved bytes and worker lifetime across resumes. Keep independent memory and instruction limits where available. | Repeated suspend/resume cannot replenish budgets. A cancelled worker holds its slot until exit. |

## Implementation order

**CM0, E0: freeze the surface.** Rerun `test/deterministic.test.ts`, `test/sandbox.test.ts` and `test/worker-lifetime.test.ts` from `packages/codemode`, and `test/suite/agent-session-codemode.test.ts` from `packages/coding-agent`. Follow the [targeted test instructions](../AGENTS.md). Inventory direct calls, discovery, branch store, images, partial output, usage and cancellation. Unsupported cases remain on the existing non-resumable path, selected before dispatch and visibly labelled.

**CM1, E1 to E3: one host contract.** Keep the current front ends. Share tool identity, validation, permission decisions, accounting and effect observations at the existing nested execution boundary. Route direct and scripted edits through the same mutation queue and byte plan. Allow bounded parallel independent reads; serialize dependent mutations. A script's `allow` list can narrow permissions, never grant them. No recursive Hunt Mode. For the first replay trial exclude model helpers, external services, arbitrary shell, live streams and private inputs.

**CM2, E4: read-only replay.** Use `sandbox.start` in an isolated experiment. Record initial source identity, engine fingerprint, tool catalog, starting store revision, virtual clock, seed, issued calls, delivery sequence and bounded synthetic results. Recreate the same initial state. Satisfy the recorded prefix from receipts without invoking tools, recharging usage or emitting duplicate UI events. Compare each request field by field. Keep new dispatch blocked until the prefix agrees. Recorded reads describe the past; validate file versions before acting on them. If the VM cannot reproduce the prefix, stop.

**CM3, E5: recover one edit.** Use the agent's existing planned [recovery journal](PI-IN-BLOOD.md#2-resume-from-the-resulting-file-not-a-status-string), not a second source of truth. Persist intent before dispatch. Separate requested, denied, dispatched, settled, delivered and committed. On resume acquire exclusive ownership, revalidate scope and inspect the target under the same queue. If the intended bytes are present, acknowledge observed state without claiming authorship. Otherwise reconcile or stop. Never infer an undone write from cancellation or a failed script. Commit staged store changes once on success. Explicit cancellation ends execution; a pause requests a safe boundary. Neither grants automatic continuation.

**CM4, after E5: transfer to Blood.** Reuse the same fixtures and host-owned call identities. Prove deterministic replay with the five existing tools first. Move scheduling and recovery decisions into trusted Blood. Only add a narrowly scoped edit capability after denial, scope, cancellation, conflict and restart tests pass and the expansion is reviewed. Evaluate official Blood separately for confinement and resumability. A working native compiler is not a sandbox. Retain confined execution if the official runtime cannot provide it.

## Privacy and recovery limits

Keep synthetic replay payloads separate from the session transcript. Durable state can contain source and tool results. Require authenticated, access-controlled local storage, expiry and size limits before real workspace persistence. Never put raw secrets, headers, environment or approval tokens in receipts. If data cannot be safely retained, disable durable resume before execution. A digest cannot reconstruct a missing result. Reject simultaneous restores and stale checkpoints after fork, compaction or tool replacement unless lineage and versions can be proved.

## Promotion test

1. Compare uninterrupted, paused and process-restarted runs across 10 fixed workflows: empty search, fan-out search, filtered aggregation, reversed delivery, permission denial, truncation, successful edit, interrupted edit, conflict and failed check. Use 10 seeded schedules per mode: **300 runs**. Require every expected outcome, zero duplicate effects or permission violations and zero stale success claims. Inject a wrong call argument, stale snapshot and duplicate write separately. The external judge must catch all three.
2. Compare direct tools, current Pi Code Mode and the Blood candidate on identical held-out multi-tool tasks with the same model and budget. Count all model-visible inputs and outputs, tool definitions, retries, failures and final answers. Target **25% fewer total tokens per solved task than direct tools**, no fewer solves than either baseline and no more than 10% p95 local overhead versus Pi Code Mode. Report single-tool tasks separately. Do not hide failure by dropping output or excluding refusals.
3. Grade with a test-owned dispatch counter, saved branch state, independent file bytes and hidden checks, not the script's summary. The sealed tasks and authorized inference budget are still missing. Keep results marked experimental until the judge runs.
