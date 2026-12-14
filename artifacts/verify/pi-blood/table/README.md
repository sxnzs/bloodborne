# Native build, in-process decisions

**Use the built table for offline comparisons. Keep Pi as the default.** The file matched all 31 frozen conversations. Against Pi alone, it met the [10% limits](../../../PI-IN-BLOOD.md#evidence-and-promotion-rules) for eight of eight workloads on the Mac and seven of eight on [native Linux x64](nuc/README.md). On Linux, text was inconclusive and all memory comparisons passed. This is not a speedup or a native agent loop.

[Build and replay](../../../../BLOOD.md#build-and-replay-the-turn-table) · [Table snapshot](turn.table) · [Paired results](paired/summary.txt) · [Paired samples](paired/measurements.json.gz) · [Checks](checks.txt) · [Audit results](audit.txt)

## What runs where

1. **Build.** The [generator](../../../../scripts/build-turn-table.mjs) sends the trusted `turn.blood` bytes to `bloodc build` once. It runs the temporary native program on 14 response frames, 18 queue frames and 30 groups of one to four flags. Each reply must match the host contract exactly, including its final newline. The generator checks the staged file against the current source, renames it into place and removes the temporary executable.
2. **Startup.** The [reader](../../../../scripts/dream/turn-table.mjs#L16) admits the 887-byte file only if its `T1` header matches the source digest and all 62 keys and verdicts match in order. Native Blood supplies the answers, but none can differ from the [host rules](../../../../scripts/dream/turn-frames.mjs). A failed build never publishes partial results. An existing file from a different policy fails admission. This is a freshness check, not authentication of an untrusted checkout.
3. **Turns.** The [entry point](../../../../scripts/dream/turn-built.mjs#L15) uses a private in-memory map. A five-flag batch looks up a group of four, a group of one and then the two results. It never groups dispatches or reads a queue early. A single input frame stops at 32 flags. Pi can still handle more tools by reducing the flags in stages. Only Pi performs effects.

The previous [inline prototype](../worker/README.md) took answers from a worker during benchmark setup. Its small memory increment did not include reading the file and checking its digest. The file now comes from the combined build, not a benchmark fixture. It belongs to the checkout, not the published Pi package.

## Linux replay in OrbStack

The [Linux x64 run](linux/README.md) loaded the Mac-built file on Node 22.23.3 with no compiler or worker. It reproduced all 3,392 observations and the frozen export digest. This checks runtime portability on the same M5, not a native Linux build or performance on a second machine.

## Direct comparison on Apple M5

Warm p95 microseconds per turn. Percentages use unrounded samples. The interval is the paired 95% estimate for the change in turn time. The final column compares p95 peak resident memory in fresh Node processes through the first conversation. It includes the loader, its imports and SHA-256 validation, not just the map.

| Workload | Pi | Built table | Change | Interval | Peak change |
| --- | ---: | ---: | ---: | ---: | ---: |
| Text | 7.25 | 7.67 | +5.8% | +4.1% to +8.1% | +4.3% |
| Success, denial and truncation | 21.42 | 21.88 | +2.1% | +2.0% to +2.5% | +4.4% |
| Reverse parallel completion | 18.29 | 18.71 | +2.3% | +1.8% to +2.7% | +4.5% |
| Cancellation | 17.79 | 18.00 | +1.2% | -0.2% to +2.4% | +4.3% |
| Model and tool changes | 14.33 | 15.17 | +5.8% | +4.9% to +6.8% | +4.4% |
| Eight calls | 41.71 | 42.42 | +1.7% | +1.0% to +2.5% | +4.5% |
| Fifth call denied | 29.46 | 29.88 | +1.4% | +1.0% to +1.7% | +4.3% |
| Combined resume, four turns (`combined`) | 18.79 | 19.42 | +3.3% | +3.1% to +3.6% | +4.4% |

**What the caller sees.** In `combined`, p95 time to first text rose from 60.63 to 62.96 µs. The simpler `resume` scenario ran only in the warm comparison. During cancellation, p95 from abort to return rose from 2.13 to 2.25 µs. Median cold readiness took about 2 to 3 ms longer. Cold tails were noisy: cancellation p95 from process start to return was 41.11 ms for Pi and 69.33 ms for the table. The gate covers warm turn time and peak memory, not cold latency. The stricter goal of staying within 2% of Pi on every workload was not met.

**Method.** Alternate which engine goes first. Use 400 warmups and 4,800 measured conversations per engine on each of 31 scenarios, giving 297,600 measured conversations and 604,800 turns. For each primary workload also run 100 fresh processes per engine, 1,600 in total. Neither timed path starts a child. The verifier checks the VM, generated JavaScript, native executable and worker separately before timing. The harness uses synthetic streams with no added delay, compares complete observations under fixed clocks before timing and checks returned messages after each timed run.

The [benchmark](../../../../scripts/dream/turn-benchmark.mjs#L192) takes nearest-rank percentiles and resamples matched conversations 1,000 times, keeping all turns together. Both upper bounds must be at most 10% above Pi. An interval crossing the cutoff is inconclusive. The 23 other warm scenarios do not vote in the gate. Run `node artifacts/verify/pi-blood/table/audit.mjs` to [recompute](audit.mjs) all 128 intervals and 64 verdicts from the three Mac archives and the [NUC archive](nuc/measurements.json.gz) without compiling anything.

## Why measure separately

The [first file run](initial/summary.txt) passed six of eight comparisons. Cancellation and eight calls were inconclusive. The original schedule balanced which engine followed which **inside** a round, but not from one round to the next. Including those transitions, the built table followed the worker 600 times per scenario and Pi only 300. On text, the table's median time to first text was 8.17 µs after the worker versus 5.75 µs otherwise. That difference appears before the first policy decision. See the [order breakdown](initial/order.txt) and [initial samples](initial/measurements.json.gz).

The direct comparison removes the worker from timing. The [four-way schedule](../../../../scripts/dream/turn-benchmark.mjs#L25) now runs each rotation after each rotation once per cycle. Pi and each table followed the worker 375 times per scenario. Both tables passed seven of eight comparisons. For text, the built table's p95 change was +7.5%, with an interval from -4.7% to +14.1%. The worker failed all eight. See the [balanced results](balanced/summary.txt) and [samples](balanced/measurements.json.gz).

The balanced run overlapped a local build and verification during part of the run. Treat it as an order check, not an idle-host replication. The paired run finished before that build began. The follow-ups also separated frame enumeration from the file reader so the JavaScript table would not import the hashing code. All runs used the same table bytes and fixtures, not independent holdouts. Order alone cannot explain the differences.

## Next decision

There is no new state to move across the process boundary. If a future policy needs more than bounded observations, compare one complete native phase against this table and Pi. Include data transfer, cancellation and queue ordering in that measurement. Do not add one worker request per decision. Profile text-only overhead before considering a default change. No model quality or real tool effects were measured here.
