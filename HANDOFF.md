# Bloodborne

Bloodborne is a fork of Pi v1.9.1 on `blood`. The agent and experimental compiler build together. See [BLOOD.md](BLOOD.md) for setup and [Dream](artifacts/DREAM.md) for offline runtime measurements.

## Paired CLI pilot

The [live comparison](artifacts/verify/agent-baseline/README.md) found no clear winner. Pi and Bloodborne each solved all six attempts, with median times of 5.549 s and 5.604 s respectively. The Bloodborne build included local Scout, compiler, and agent-loop changes. Two runs per task are too few to establish a general speed or cost difference.

**Next:** Test a smaller set of tool declarations before tuning the scheduler. Bloodborne used three fewer model turns overall (17 vs 20), but its first request carried 713 extra tokens in every pair.

## Turn comparison, 2026-12-13

Keep the TypeScript loop. The [persistent native worker](artifacts/verify/pi-blood/worker/README.md) matched all 31 frozen conversations, including 244 decisions in one process. Measured warm p95 turn time rose 102.3% to 398.8% across the original eight workloads. Even an echo without the policy took 7.38 µs per round trip at the median. No production engine changed.

`npm run build:bloodborne` now generates a [62-entry turn table](artifacts/verify/pi-blood/table/README.md). The offline controller reads it once. On the Mac, all eight workloads met both 10% limits against Pi. The largest p95 increases were 5.8% for warm turn time and 4.5% for peak memory. The prior 0.3% memory result used inline answers, not the file loader. A balanced four-way comparison passed seven workloads, with text inconclusive.

The [native Linux x64 replication](artifacts/verify/pi-blood/table/nuc/README.md) rebuilt the identical table and matched the frozen export. After correcting Linux peak memory accounting, seven workloads met both limits. Text latency was inconclusive (+8.5%, 95% interval +6.9% to +10.1%). Next, profile the text-only path. Native Linux ARM64 is still untested.

The [OrbStack replay](artifacts/verify/pi-blood/table/linux/README.md) reproduced the frozen export on Linux x64 with Node 22 and no compiler. The attached kit passed in a separate disposable container. This was emulation on the same M5, not a second benchmark host.

## Tool comparison, 2026-12-11

Keep the agent loop in TypeScript. Blood saved about 10 ms per call at the median when both runtimes ran the same commands. When JavaScript counted lines itself, Blood's lead narrowed to 2.18 ms for file counts and 1.76 ms for export counts. This measures tool execution, not time spent in the agent loop.

All 168 measured executions returned the expected answers. One pass through the five tasks cost an estimated 171 call and result tokens for Blood, 223 for matched Code Mode, or 192 with inline JavaScript where possible. These are estimates for hand-written calls, not provider usage. [Benchmark log](artifacts/verify/blood-benchmark.log)

## Verification, 2026-12-12

`node scripts/verify-blood.mjs` now uses an isolated Pi profile and checkout wrappers. All nine checks passed in a [clean offline build](artifacts/verify/bloodborne-fresh.log) with an empty home, supplied provider data and external binaries. Both capability denial and the nested Bash guard produced zero Bash starts. The [local profile smoke test](artifacts/verify/bloodborne-profile.log) also passed with `--profile`.

Five external tools and generated provider data still come from outside the checkout. See [build prerequisites](BLOOD.md#build-and-verify-without-a-pi-profile).
