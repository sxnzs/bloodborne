# Paired CLI baseline

This two-round pilot found **no clear overall winner**. Both CLIs solved all six attempts with nearly identical median times. Bloodborne used three fewer model turns overall, but its first request carried **713 extra tokens in every pair**.

| [Measured runs](results.json) | Upstream Pi | Bloodborne |
| --- | ---: | ---: |
| Verified | 6/6 | 6/6 |
| Median CLI wall time | 5.549 s | 5.604 s |
| Model turns, total | 20 | 17 |
| Median first prompt, tokens | 1,888 | 2,601 |
| Total tokens per solve, including cache hits | 8,194 | 8,496 |
| Estimated USD per solve | 0.000601 | 0.000611 |

## Compact follow-up

**Keep compact mode opt-in.** With a runnable count example, the first prompt was 207 tokens smaller than upstream in each pair. Bloodborne solved count and fix but missed the exact trace answer. This is not a quality or speed win.

| One round per variant | Solved (Pi / fork) | Median first prompt (Pi / fork) | Tokens per solve (Pi / fork) |
| --- | --- | --- | --- |
| [Compact, syntax hint](compact.json) | 3 / 3 | 1,881 / 1,650 | 9,812 / 10,103 |
| [Compact, runnable example](compact-example.json) | 3 / 2 | 1,880 / 1,673 | 7,477 / 6,547 |

Each row has its own fresh upstream control. The first compact count took eight Blood calls with seven errors. After replacing the placeholder with a complete program, the next count took one call with no error. The reports omit call arguments and answer text, so they cannot establish why those calls failed or whether trace failed on content or formatting. Failed attempts count toward tokens per solve.

Both comparisons used the pilot's upstream version, model, wrapper digest, tasks and grading. The fork was a working build based on `25f5d692f` with local policy tables, compiler, Scout and compact changes. To repeat the final configuration, use the live command below with `--compact --rounds 1` instead of `--rounds 2`. The fork requests read, edit, Blood and Scout, leaving bgrep and bfd available for nested calls. The control is unchanged. This tests the combined tool selection and declaration changes, not either in isolation.

An earlier two-round compact batch was invalidated by the 60-second timeout on Pi's second count. Its seven completed sessions are excluded, not zero-cost. The two complete batches each ran only one round, without reversing order on the same task. Don't pool the variants or extrapolate from these three tasks.

## What changed by task

- **Count:** Bloodborne was faster in both trials.
- **Trace:** Each CLI won once. In Bloodborne's faster trial, one Scout call returned 891 bytes and the model finished in two turns. The other trial used `grep`, `find`, and `read` and took three turns.
- **Fix:** Bloodborne was slower in both trials. Both CLIs took four turns each time.

**Next measurement:** Test a smaller set of tool declarations before tuning the scheduler. Across 71.23 seconds of CLI wall time, reported assistant durations totaled 67.53 seconds and top-level tool durations totaled 184 ms. These durations can overlap.

Two repeats cannot establish a general speedup, cost advantage, or quality difference. We did not control provider latency, sampling, or cache state. USD figures are Pi's usage estimates, not subscription charges.

## What was measured

- **Host and model:** Linux ARM64, Node 22.24.0, OpenCode Go `deepseek-v4.1-flash` with low thinking.
- **Builds:** Upstream Pi 1.9.1 (`85d8aa110`), not the installed 1.10.0, versus a Bloodborne working build based on `0eb0954be`. The benchmark commit excludes the local Scout, compiler, and agent-loop changes and external argv-only wrappers used in the pilot. The wrapper digest is in [results.json](results.json). A clean checkout of `0eb0954be` is not the measured build.
- **Tools:** Both CLIs received `read`, `grep`, `find`, `ls`, and `edit`. Bloodborne also received `blood`, `blood_scout`, `bgrep`, and `bfd`. We disabled extension discovery, skills, project instructions, and MCP. This compares configured tool sets, not defaults or the scheduler in isolation.
- **Timing:** Trials ran one at a time in fresh processes on the same regenerated synthetic fixture. We reversed the order in round two. Wall time spans startup through process exit, excluding setup probes, fixture preparation, and grading.
- **Usage:** Only final message events count. A failed answer consumes tokens; an incomplete stream invalidates the batch.

Count and trace require exact answers and unchanged files. Fix requires the exact one-operator patch, not a claim of success. No generated code is executed by the grader. The temporary directory is **not a security sandbox**; run only with trusted extensions in a disposable environment.

## Reproduce

From the fork root, build Bloodborne and install matching provider data per [BLOOD.md](../../../BLOOD.md). To build the control with the same catalog:

```sh
set -eu
base=$(mktemp -d)
git archive 85d8aa1104042064da11f68c1f77cbd931dbb769 | tar -xC "$base"
cp -R packages/ai/src/providers/data "$base/packages/ai/src/providers/"
(
  cd "$base"
  npm ci --ignore-scripts
  for p in telemetry schema chord tui codemode mcp; do npm -w packages/$p run build; done
  npm -w packages/ai run build:offline
  for p in durable env agent; do npm -w packages/$p run build; done
  npm -w packages/coding-agent run build:unbundled
)
```

The next command **uses live provider quota** for 12 sessions. Pi's `--offline` disables background refresh, not model calls. Supply a Scout-enabled build and trusted wrappers that execute bgrep and bfd directly without a Bash tool. Omit `--wrappers` for a separate matched-tools control on stock builds, not a replication of the archived tool set.

```sh
node scripts/benchmark-agent.mjs --live --rounds 2 \
  --vanilla "$base/packages/coding-agent/dist/cli.js" \
  --wrappers "$HOME/.pi/agent/extensions/blood.ts" \
  --model opencode-go/deepseek-v4.1-flash > "$base/new-results.json"
```

Offline tests and optional local audit:

```sh
node --test scripts/agent-metrics.test.mjs
node scripts/audit-sessions.mjs /path/to/session.jsonl
```

The audit counts all saved branches in explicitly supplied non-fork v3 files, including compaction and other usage entries. Repeated reads mean byte-identical nonempty successful read text within a session, not necessarily wasted work. Historical sessions lack independent grading; do not report their cost per solve. No private session data is included here.
