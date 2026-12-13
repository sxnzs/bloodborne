# Bloodborne

Fork of Pi v1.9.1 on `blood`. The agent and experimental compiler now build together. See [BLOOD.md](BLOOD.md) for setup and [Dream](artifacts/DREAM.md) for the latest measurements.

## Decision, 2026-12-11

Keep the agent loop in TypeScript. Blood saved about 10 ms per call at the median when both runtimes ran the same commands. When JavaScript counted lines itself, Blood's lead narrowed to 2.18 ms for file counts and 1.76 ms for export counts. This measures tool execution, not time spent in the agent loop.

All 168 measured executions returned the expected answers. One pass through the five tasks cost an estimated 171 call and result tokens for Blood, 223 for matched Code Mode, or 192 with inline JavaScript where possible. These are estimates for hand-written calls, not provider usage. [Benchmark log](artifacts/verify/blood-benchmark.log)

## Verification, 2026-12-12

`node scripts/verify-blood.mjs` now uses an isolated Pi profile and checkout wrappers. All nine checks passed in a [clean offline build](artifacts/verify/bloodborne-fresh.log) with an empty home, supplied provider data and external binaries. Both capability denial and the nested Bash guard produced zero Bash starts. The [local profile smoke test](artifacts/verify/bloodborne-profile.log) also passed with `--profile`.

Five external tools and generated provider data still come from outside the checkout. See [build prerequisites](BLOOD.md#build-and-verify-without-a-pi-profile).
