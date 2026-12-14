# Should Blood decide the next turn?

**Keep the TypeScript loop.** All six candidate paths matched Pi on 31 scripted conversations, 63 provider requests and 3,392 observations per path. Running Blood-generated JavaScript for every decision missed the 10% latency limit on all eight workloads. Precomputing 62 answers and combining groups of flags met both local limits on all eight. That version still runs the loop in JavaScript and relies on Pi for streaming, permissions and tools.

## Results on one Apple M5

Warm p95 per turn, in microseconds. The last column compares the grouped table with Pi using unrounded samples.

| Workload | TypeScript | Generated JS | Small table | Grouped table | Grouped vs Pi |
| --- | ---: | ---: | ---: | ---: | ---: |
| Text | 7.75 | 29.54 | 7.71 | 7.83 | +1.1% |
| Success, denial and truncation | 22.46 | 41.58 | 22.42 | 22.46 | 0.0% |
| Reverse parallel completion | 20.17 | 45.75 | 19.50 | 19.58 | -2.9% |
| Cancellation | 28.38 | 45.50 | 26.88 | 26.75 | -5.7% |
| Model and tool changes | 15.00 | 37.96 | 15.00 | 15.25 | +1.7% |
| Eight calls | 41.88 | 69.50 | 52.33 | 41.92 | +0.1% |
| Fifth call denied | 30.71 | 55.75 | 38.83 | 30.58 | -0.4% |
| Combined four-turn resume | 19.50 | 36.83 | 19.54 | 19.58 | +0.4% |

**Why grouping matters.** Four calls fit the small table. Five require the generated program again, pushing p95 26.5% above Pi. The grouped version looks up four flags, one flag, then the two resulting answers. Replaying the eight policy decisions in that conversation took 7.00 µs at p95 with the small table versus 0.33 µs grouped. Only the flags are grouped, never the tools.

**What it costs.** Across 38,400 measured warm conversations, the largest grouped p95 turn increase was 1.7%. The highest upper confidence bound was 7.7%. Across 3,200 cold runs, p95 peak memory grew at most 3.6% with grouping, and the largest increase in observed maxima was 3.8%. The grouped version added 1.68 to 2.04 ms to median startup time. On the cancellation workload, p95 from process start to return rose from 25.75 to 28.57 ms, an 11.0% increase. Cold startup is separate from the warm turn limit.

**What the caller sees.** On the combined workload, warm p95 time to first text was 60.38 µs for Pi, 119.42 µs for direct execution and 61.25 µs grouped. In the cancellation case, warm p95 from abort to return was 3.50, 17.25 and 3.46 µs respectively. These are local timings, not predictions about model response time.

**Follow-up.** The [persistent worker comparison](../worker/README.md) uses this exact corpus and measures startup, cancellation and memory. This earlier VM and native correctness replay did not measure those costs. Repeat on a second host before considering a change to the default.

## What the old comparison missed

* **What can disagree even if the final answer matches?** On continuation, Pi appends to the caller's existing history. The first candidate returned the right messages but left that history stale. [The failing trace](resume-red.txt) exposed this at the very last observation. The driver now preserves both the returned history and the caller's view.
* **What was compared?** Each engine received a fresh in-memory Pi faux provider and synthetic tools. We took immediate snapshots of the provider model, complete transcript including system/tool declarations, non-callback options, signal state, streaming events, hooks, queue reads, handler invocations, results, returned messages and caller history. IDs and chunk sizes are fixed. Only the correctness run freezes clocks. This is the agent's provider boundary, not HTTP or a live session.
* **How was equality tested?** Strict field comparisons in observation order, not hashes or serialized strings. A barrier makes parallel completion order the reverse of request order. Results still have to reach the model in request order. Two truncated calls produce two errors but no handlers. In the sequential cancellation fixture the low-level loop makes one further request with an already aborted signal. That is not a second live inference.
* **What checks the comparator?** The [verifier](../../../../scripts/verify-turn.mjs#L55) asserts specific Pi behavior and detects a changed error string deep in the next provider request. The controller rejected 16 incompatible verdicts, including empty output, a dropped continuation and forbidden queue reads. All six paths agreed on 66 valid frames and rejected 15 malformed or impossible ones. A separate run against the saved original TypeScript build matched the rebuilt reference on all 3,392 observations. [Check receipts](checks.txt).
* **What happens at 33 calls?** A single 33-flag frame is invalid. The first driver incorrectly treated that as a limit on Pi. The [revised driver](../../../../scripts/dream/turn-loop.mjs#L29) groups only the termination flags. A batch is settled if every group is settled. Pi dispatches the original batch exactly once. Both 33-call cases matched, including all result IDs, the next request in the mixed case and the final event in both. The model-facing VM's separate tool limit is unchanged.

The [synthetic traces](conversations.json.gz) contain one copy of each matching conversation and its policy inputs and outputs. The verifier compares objects before exporting JSON, which omits undefined-valued fields. Each conversation runs separately under generated JavaScript, three lookup variants, the VM and a native executable. Blood receives only bounded tags and flags. The driver checks each verdict against the allowed response classification, batch termination or queue action before using it. A mismatch stops the run, with no retry or engine change. Pi still handles tool declarations, streaming, batch execution and permission hooks. This is a mixed implementation, not a native Blood loop.

Two [additional cases](../../../../scripts/dream/turn-fixtures.mjs#L50) were held out of controller and table development, not independently sealed. `five` places a denial immediately past the four-flag table boundary. `combined` resumes an existing conversation, finishes parallel calls out of order, denies one call, skips two truncated calls, applies a result override, consumes two steering messages and accepts a follow-up instead of making a redundant request.

## Timing protocol

* The existing [promotion rule](../../../PI-IN-BLOOD.md#evidence-and-promotion-rules) allows at most 10% worse p95 local turn latency and peak memory. Compare each workload to TypeScript, not to a different tool implementation. A good mean cannot offset a slow tail.
* For each of eight workloads, run 400 warmups then 1,200 matched conversations per variant. Rotate order so every variant occupies every position and follows every other variant equally often within a round. Use the real faux stream with zero added wait. Warm time includes local stream generation, validation and synthetic tool work. It excludes fixture setup, tracing, compilation and result assertions. Charge queue and preparation work to the turn that caused it. Compare outputs after timing.
* Separately run 100 fresh Node processes per variant per workload. Report process start to fixture readiness, first text delta when present, return, and peak resident memory through the first conversation, not steady-state heap growth. The TypeScript entry point does not import the experimental driver, tables or generated policy. There are 3,200 fresh processes and zero child processes inside a timed conversation. VM and native launches are for correctness only.
* Nearest-rank percentiles pool individual turns within each workload. The paired 95% intervals resample whole conversations 1,000 times, retaining turn order and variant pairing. Compare p95 warm turn time and p95 of fresh process memory peaks. A lower bound above 10% fails; an interval spanning the limit is inconclusive. These are within-run estimates on one machine, not portability claims. [Raw measurements](measurements.json.gz) and [full percentiles](summary.txt).

`js` runs the compiler's JavaScript output on every policy call. `small` evaluates the 32 possible response and queue frames plus all 30 patterns of one to four batch flags at setup. Longer batches run the generated code directly. `fold` uses the same 62 answers but combines groups of up to four flags through the table. The verifier checks 1,020 longer patterns against direct execution, including every pattern through eight flags. The 32-entry `fixed` version is a correctness control only. Standalone replay times recorded policy frames without frame construction, the provider, tools or loop. It is not a subtraction from turn latency.

Reproduce with [the offline command](../../../../BLOOD.md#compare-complete-offline-conversations). No private profile, API key, paid traffic or production switch is required.
