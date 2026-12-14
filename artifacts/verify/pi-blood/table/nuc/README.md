# Native Linux x64 replication, 2026-12-13

**Keep Pi as the default.** The NUC reproduced the Mac table and the frozen conversation export byte for byte. Seven workloads met both 10% limits. Text was inconclusive: p95 rose from 26.38 to 28.63 µs, an 8.5% increase with a 95% interval of 6.9% to 10.1%. All eight memory comparisons passed.

[Native build](build.txt) · [Full run](summary.txt) · [Raw samples](measurements.json.gz) · [Independent recalculation](audit.txt) · [Mac comparison](../README.md)

| Workload | Warm turn p95 change (95% interval) | Peak memory p95 change |
| --- | ---: | ---: |
| Text | +8.5% (+6.9% to +10.1%) | +4.4% |
| Success, denial and truncation | +3.6% (+3.1% to +4.0%) | +4.2% |
| Parallel completion | +2.9% (+2.2% to +3.4%) | +4.2% |
| Cancellation | +1.2% (+0.2% to +2.0%) | +4.3% |
| Model and tool changes | +7.3% (+6.8% to +7.9%) | +4.3% |
| Eight calls | +3.0% (+2.5% to +3.3%) | +4.2% |
| Fifth call denied | +3.2% (+2.7% to +3.6%) | +4.1% |
| Combined resume | +4.7% (+4.3% to +5.1%) | +4.1% |

## Why the first memory result was invalid

The [first run](invalid-rss.txt) reported the same 864,180 KiB p95 for both text engines. Linux [preserves resource usage across exec](https://man7.org/linux/man-pages/man2/getrusage.2.html). The launcher had already accumulated the warm samples. A fresh child reported a peak from before it loaded Node.

**Control:** allocate and touch buffers of 0, 128 and 256 MiB in the same parent before launching identical text trials. The [old measurement](before.txt) climbed from 58,508 to 452,256 KiB. The [corrected measurement](after.txt) stayed between 59,616 and 59,720 KiB. The [cold sampler](../../../../../scripts/dream/turn-fixtures.mjs#L209) now reads Linux's per-image `VmHWM` after the conversation, outside timing. This is a [kernel estimate](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html), not exact allocation accounting. Missing data stops the run. Other platforms keep the existing counter.

The table above uses the complete rerun only, not a mix of the two runs. The first run's gate labels are invalid. No part of the agent loop or policy changed.

## Reproduction

Intel Core i7-10710U, 12 logical CPUs, CachyOS x64, Node 26.14.0 and Rust 1.100.1. The one-minute load average was 0.92 before the run. The host was lightly loaded, not reserved. Node and Rust versions differ from the Mac, so this tests replication, not CPU speed.

In a disposable network-isolated workspace with an empty home, build the compiler with `cargo build --manifest-path compiler/Cargo.toml --release --frozen` using vendored lockfile dependencies. With the same built Pi JavaScript as the Mac, run `node scripts/build-turn-table.mjs`, then the [restricted replay and paired benchmark](../../../../../BLOOD.md#build-and-replay-the-turn-table) with system Rust on `PATH`. Add `--trace` with a fresh output path to compare the export. No live model, profile, or worker during timing.

Both runs matched 31 conversations, 63 requests and 3,392 observations per engine. The corrected run measured 604,800 warm turns plus 1,600 fresh processes. Run `node artifacts/verify/pi-blood/table/audit.mjs` from the repository root to verify the archive and recalculate all 16 NUC intervals. Native Linux ARM64 remains untested.
