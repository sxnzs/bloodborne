# OrbStack offline checks, 2026-12-13

**The Mac-built table ran unchanged on Linux x64.** OrbStack 2.2.5 emulated x64 on the same Apple M5. The local image cache had no usable Linux ARM64 layers. Neither test image had Rust on its search path. This run did not rebuild Blood on Linux, test Linux ARM64 or measure speed.

## Pi replay

The [Node log](loop.txt) covers two runs on Node 22.23.3 and glibc 2.36.

1. The [restricted verifier](../../../../../scripts/verify-turn-table.mjs) compared Pi with the [built entry point](../../../../../scripts/dream/turn-built.mjs) using the [checkout permission flags](../../../../../scripts/verify-bloodborne.sh#L15) and an empty `PATH`. All 31 conversations matched on 3,392 observations. It also rejected 558 wrong verdicts and 528 invalid flag positions.
2. A separate export used the same fixed clocks as the [full verifier](../../../../../scripts/verify-turn.mjs#L275). It compared events in order and recorded 244 table decisions for 63 simulated requests. The container had no copy of the expected traces. On the Mac, the SHA-256 of the uncompressed [frozen export](../../turns/conversations.json.gz) matched the digest from Linux.

Fresh processes refused to import the controller when the table was missing, its header was stale or `T1Rl1` said `dispatch` instead of `truncate`. Restoring the file restored startup. A [separate Python reader](reader.txt) checked all 244 recorded answers against the same table, including batches longer than four flags.

## Attached installer

The [archive check](archives.txt) matched all 52 archive and executable hashes against the included lock file and checked the binary formats. This checks consistency, not the publisher's identity. The zipapp entry point is `__main__.py:419`. The source checkout's installer test suite was not included.

The [installer log](kit.txt) shows the offline `linux-x64-baseline` path on Python 3.12.16 and glibc 2.41. With `--all`, it verified 10 programs, 24 shared skills, Claude and Gemini copies and guides for five hosts. All five Bloodborne tools worked on synthetic data. `bpm` has no baseline build. Without native `rg` and `fd`, the installer skipped both wrappers.

The failures in the log were deliberate. A local skill edit blocked verification and uninstall. Restoring it allowed removal of all 257 managed files. A failed fallback check rolled back the install. An existing unmanaged `bgrep` blocked both preview and installation without changing it. All five Mac tool hashes differ from the kit's Mac pins and still match the [pre-test inventory](../../reference/manifest.txt#L7). Nothing was installed on the Mac.

## Isolation

Each check used a separate disposable container. Inputs went through standard input, not a host mount. The Node run received the JavaScript builds, package metadata, workspace links, `partial-json`, replay scripts, policy and table. Only the installer container received the zipapp. No model, account, personal profile or real agent tool was used for the conversations.

The checks used cached images only (`--pull=never`), loopback only (`--network=none`), a read-only root, an in-memory `/tmp`, UID 65534, no capabilities and no new privileges. No test container remained afterward. The local image count stayed at nine.
