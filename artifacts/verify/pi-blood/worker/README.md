# Should Pi call a persistent native Blood worker?

**No. Keep the TypeScript loop.** One worker matched all 31 frozen conversations: 63 simulated provider requests, 3,392 observations and 244 policy decisions in order. Keeping it alive removed repeated launches but not the wait for each reply. On the eight primary workloads, measured warm p95 turn time rose **102.3% to 398.8%**. The sum of host and worker memory peaks rose 4.4% to 4.7% at p95, within the [10% limit](../../../PI-IN-BLOOD.md#evidence-and-promotion-rules).

[Reproduce](../../../../BLOOD.md#benchmark-the-persistent-worker) · [Full percentiles and intervals](summary.txt) · [Raw samples](measurements.json.gz) · [Recalculation](audit.txt) · [Checks](checks.txt)

**Follow-up:** The [built table comparison](../table/README.md) replaces the inline seed below with a validated file. It also addresses an imbalance between consecutive rounds and measures the two in-process paths without the worker. The numbers on this page describe the original experiment.

To check this result without building or launching Pi, run `node artifacts/verify/pi-blood/worker/audit.mjs` from the checkout root. The [independent calculation](audit.mjs#L37) checks both archive contents, then recomputes the percentiles, all 48 paired intervals and all 24 pass or fail decisions from the saved samples.

## What changed on the same machine

Apple M5, 2026-12-13. Times are warm p95 microseconds per turn. Both tables use the same grouping rule. The last two columns compare the worker to the freshly measured Pi reference, using unrounded samples.

| Workload | Pi | JS-filled table | Native-filled table | Worker | Time change | Peak memory change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Text | 10.42 | 10.83 | 11.13 | 51.96 | +398.8% | +4.4% |
| Success, denial and truncation | 24.58 | 25.25 | 25.42 | 67.25 | +173.6% | +4.6% |
| Reverse parallel completion | 23.58 | 23.83 | 23.83 | 61.79 | +162.0% | +4.4% |
| Cancellation | 23.88 | 23.79 | 23.96 | 52.00 | +117.8% | +4.4% |
| Model and tool changes | 17.58 | 17.92 | 18.42 | 60.71 | +245.2% | +4.6% |
| Eight calls | 47.21 | 47.38 | 47.83 | 97.67 | +106.9% | +4.5% |
| Fifth call denied | 36.00 | 35.83 | 36.08 | 72.83 | +102.3% | +4.5% |
| Four-turn resume | 21.33 | 21.71 | 22.38 | 71.13 | +233.4% | +4.7% |

The worker failed all eight latency comparisons. Even its most favorable lower confidence bound was +96.7%. Its p95 point estimate also exceeded the limit on the other 23 scenarios. The four variants together ran 148,800 measured conversations and 302,400 turns. The single warm worker handled 390,400 requests including warmup. Its resident memory snapshots stayed between 1,968 and 2,016 KiB.

**What a caller waits for.** On resume, p95 time to first text rose from 61.83 to 210.79 µs. On cancellation, p95 from abort to return rose from 2.71 to 25.21 µs. These large ratios describe small local delays, not time spent waiting for inference.

**Startup.** In 3,200 fresh-process trials, median time to readiness increased by 2.23 to 2.87 ms with the worker, 1.62 to 2.05 ms with the JS-filled table and 0.03 to 0.63 ms with the native-filled table. Fresh processes reused built files. Separately, compiling the worker with rustc took 410.79 ms, and its first launch to ready took 147.53 ms once. Cold tails were noisy: the worker's p95 start-to-return difference ranged from 6.79 ms faster to 8.89 ms slower. Do not infer a cold speedup.

## Why persistence did not solve it

The text case allows about 1.04 µs extra per turn. It needs four answers. To isolate the process boundary, the [replay](../../../../scripts/dream/turn-worker-benchmark.mjs#L44) alternated the worker with the same binary echoing frames without evaluating Blood. Each sample averaged 244 serial round trips. The median was **7.38 µs for echo and 7.91 µs for native decisions**. In a separate instrumented run of 24,400 calls, the policy itself averaged 0.73 µs. Echo replies differ slightly in size and the instrumented run includes timer overhead. These are diagnostics, not quantities to subtract from turn p95.

**Does the cost track decision count?** For each of the first six workloads, divide the paired median extra conversation time by the decision count. The lower median of those six rates was 9.83 µs per decision. Applying that rate to the other 25 scenarios gave a median absolute percentage error of 2.71%. For example, 17 decisions on resume implied 167.17 µs extra versus 176.67 µs observed. This describes the same run, not a prediction for a new host or corpus.

**Could timing or order explain the failure?** Splitting each primary workload by the worker's position in the rotation left a minimum p95 penalty of 91.63% across 32 comparisons. Splitting instead into 96 consecutive 100-round blocks left a minimum of 44.60%. Both exceed 10%.

## Decisions

1. **Keep Pi in charge.** The worker missed both the 10% cutoff and the stricter experimental goal of staying within 2% of Pi's warm p95. Do not batch future queue reads to save trips: a previous answer may forbid the read.
2. **Use the native-filled table as an offline comparison, not a replacement.** Both tables passed all eight comparisons. The JS-filled one had the smaller worst p95 time penalty (+4.0% versus +6.8%). Filling the table before launch reduced the largest memory increase from 3.6% to 0.3%. Both still depend on Pi. The native-filled table's highest latency upper bound was +9.7%, close to the cutoff.
3. **Change the boundary before another port.** For this closed set of decisions, test generating and validating the table alongside the build. If future decisions need state that cannot fit a table, compare a whole native phase against this baseline instead of adding a round trip per decision. Keep the parity checks in `npm run verify:bloodborne`. A second idle host was unavailable, so portability remains unverified. The default is unchanged.

## What the comparison tests

The [native adapter](../../../../scripts/dream/turn-worker-checks.mjs#L11) takes `bloodc emit-rust` output for the checked-in [turn policy](../../../../packages/agent/blood/turn.blood) and replaces only the standalone entry that reads until EOF. It refuses an unexpected entry or a second generated function. Rust supplies [framing and process I/O](../../../../scripts/dream/turn-worker.rs). The compiled Blood function gets a fresh machine, output buffer and million-step budget on every call. Only the process persists. This is the checkout's experimental compiler, not an official toolchain.

The [host](../../../../scripts/dream/turn-worker.mjs) sends a sequence number, byte length and 4 to 35 bytes of tags and flags. No prompts, tool arguments, paths or transcripts cross that boundary. The worker has an empty environment but runs as the same user. It is not a sandbox. One request can be outstanding. The [controller](../../../../scripts/dream/turn-loop.mjs#L11) checks the exact verdict before acting. Startup requires a ready message. Shutdown requires an exact count and clean exit.

The [fault tests](../../../../scripts/dream/turn-worker-checks.mjs#L63) cover a missing worker, a timeout, bad replies and failure before or after dispatch. Failure before the first valid dispatch stopped the run with zero handler calls. After a valid dispatch, the first synthetic handler ran once. When the worker died on the next request, the controller neither retried the handler nor reported success. There is no fallback.

The live TypeScript loop is the reference. The three candidates share the offline JavaScript controller and Pi's existing stream handling, hooks and tools:

* `worker` asks the native program for every decision, including the last queue check. It never consults a table.
* `fold` is the [previous grouped table](../turns/README.md), filled by running generated JavaScript at process startup.
* `seed` loads the same 62 answers from native execution during benchmark preparation. The cold entry includes the answers, checks them at startup and combines groups of at most four flags at runtime. No native process runs during those trials. This is an experiment in moving work to build time, not a native loop.

## How to read the evidence

1. **Correctness first.** Compare complete objects to Pi with fixed clocks before exporting the [synthetic conversations](../turns/conversations.json.gz). Require the previous export's SHA-256 before timing. Timed runs use real clocks and compare returned messages, not full traces, after timing. The [comparator](../../../../scripts/dream/turn-fixtures.mjs#L194) zeroes empty system message timestamps, plus timestamps and any durations on tool results and aborted assistant messages.
2. **Latency.** Run 400 warmups and 1,200 measured conversations per variant per scenario. Rotate the four variants through each position and each distinct adjacent pair. Reuse one worker for all 31 scenarios, with no per-turn launches. Include the faux stream, queue checks, hooks, synthetic tools, validation and waiting for replies. Exclude setup, trace collection and result comparison.
3. **Startup and memory.** Each cold latency trial uses one Node process for Pi or either table, two processes for the worker (Node plus one native child). Run 100 trials per variant per primary workload. Time Node start through the first conversation's return, including worker startup but excluding teardown and compilation. Repeat the worker case 100 more times per workload with `/usr/bin/time` as a third process to measure the child's lifetime peak. Add it to that trial's host peak through return. Exclude the monitor's memory and do not use this trial's latency. The sum can overstate simultaneous resident memory. Worker-only snapshots between workloads cannot rule out transient spikes.
4. **Decision rule.** Use nearest-rank p95 across individual warm turns and across cold process peaks. Resample matched conversations 1,000 times, keeping all turns together, to estimate paired 95% intervals. Both upper bounds must be at most 10% worse than Pi on every primary workload. A lower bound above 10% fails; an interval crossing the limit is inconclusive. The other 23 scenarios are additional warm observations, not extra votes in the gate.

This measures local work on synthetic streams, not live model latency, arbitrary races, real tool side effects or task success. The worker does not own streaming, tool execution or cancellation. In particular, the cancellation workload aborts during a hook, not while a worker request is stalled.
