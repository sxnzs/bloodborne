# Paired CLI baseline

No clear overall winner in this small pilot. Both solved all six attempts. Bloodborne saved three model turns but added **713 first-request tokens in every pair**. Test a smaller tool declaration set next, before tuning the scheduler: the CLI runs spent 67.53 of 71.23 seconds in reported assistant durations, versus 184 ms of summed top-level tool durations. These durations are not an exclusive wall-time breakdown.

| [Measured runs](results.json) | Upstream Pi | Bloodborne |
| --- | ---: | ---: |
| Verified | 6/6 | 6/6 |
| Median CLI wall time | 5.549 s | 5.604 s |
| Model turns, total | 20 | 17 |
| Median first prompt, tokens | 1,888 | 2,601 |
| Total tokens per solve, including cache hits | 8,194 | 8,496 |
| Estimated USD per solve | 0.000601 | 0.000611 |

Counting was faster in both Bloodborne trials; editing was slower in both. The trace task split: the one Scout call returned 891 bytes and finished in two turns; the other Bloodborne trace used grep, find and read and took three. Two repeats cannot establish a general speedup, cost advantage or quality difference. Provider latency, sampling and cache state were uncontrolled. USD uses Pi's usage estimates, not subscription charges.

## What was measured

Linux ARM64, Node 22.24.0, OpenCode Go `deepseek-v4.1-flash`, low thinking. The upstream CLI was built from Pi 1.9.1 (`85d8aa110`), not the installed 1.10.0. The fork was a **working build** based on `0eb0954be` with local Scout, compiler and agent-loop changes. Those changes and the external argv-only wrappers are not shipped in this benchmark commit. The wrapper digest is in the JSON. Do not attribute these results to a clean checkout of `0eb0954be`.

Both CLIs got read, grep, find, ls and edit, without discovered extensions, skills, project instructions or MCP. Bloodborne also got blood, blood_scout, bgrep and bfd. This compares configured tool sets, not defaults or the scheduler in isolation. Trials ran serially in fresh processes on the same regenerated synthetic fixture, reversing order on round two. Setup probes are excluded. Wall time includes startup through process exit, not fixture setup or grading. Only final message events count toward usage. A failed answer consumes tokens; an incomplete stream invalidates the batch.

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
