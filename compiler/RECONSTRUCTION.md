# Blood compiler evidence from bpack, Thorn and Casket

The strongest comparison is Casket built twice: once as its own CLI and once as a library in Thorn. Both applications ship Linux x86-64 and macOS arm64 executables. This lets us hold the source constant while comparing application and target changes. There is no public bpack binary in this sample.

## Definition identifiers

All four binaries contain NUL-terminated ASCII records of the form `namespace.name#0123456789ab` or `#0123456789ab`. The suffix has 12 lowercase hexadecimal digits. Both Mach-O `__TEXT,__blood_blame` sections are sorted by suffix. Each ELF `.blood_blame` section has 32 ascending runs.

The ELF order is reproducible. For each complete record without its NUL terminator, compute `(XXH3_64bits(record) >> 27) & 31`. Sorting by this group, then by suffix, predicts the observed order of all 210 Casket and 2,337 Thorn records. This matches LLD's [mergeable string handling](https://github.com/llvm/llvm-project/blob/main/lld/ELF/SyntheticSections.cpp) and [stored hash bits](https://github.com/llvm/llvm-project/blob/main/lld/ELF/InputSection.h). This calculation takes the already labeled string as input. It explains linker placement and cannot generate the suffix.

| Release | Linux records | macOS records | Identical records on both | Linux / macOS names matched to source |
| --- | ---: | ---: | ---: | ---: |
| [Casket 0.1.0](https://github.com/anomalyco/casket/releases/tag/v0.1.0) | 210 | 842 | 210 | 18 / 34 |
| [Thorn 0.3.7](https://github.com/anomalyco/thorn/releases/tag/v0.3.7) | 2,337 | 2,334 | 2,309 | 60 / 56 |

The four tables share 134 identical `std.` records and ten identical `casket.` records. Across the union, 77 distinct names match top-level declarations. For example, `casket.check_roots#0f74e3a9345b` appears in all four and resolves to `casket/lib/plan.blood:48`. `casket.plain#12caae2ecb81` appears only in the Casket macOS build. Missing metadata alone cannot establish whether code was omitted or inlined.

Thorn's `build.sh:41-42` moves the pinned Casket `lib/` tree under `pkg/casket/`. That tree and Casket v0.1.0's `lib/` have the same Git tree ID, `5f4140c49c9b6a581264cf7ee1b5bdfc8f70910e`. For each name present in both applications on a common target, count the name once and check whether any same-target pair differs:

| Declaration | Paired names | Different suffixes |
| --- | ---: | ---: |
| `pub fn` | 4 | 0 |
| `fn` | 11 | 0 |
| `priv fn` | 4 | 4 |

For example, `casket.copy_stamp` has ID `4d0f4ae53a90` in Casket and `8b0a8531a218` in Thorn on both targets. `copy_link_text`, `copy_set_mode` and `remember_ancestors` also change. A hash of just the qualified name and source text cannot explain this. Explicit private declarations may incorporate file or workspace identity. Build context, toolchain revision and dependency resolution also vary; the sample cannot isolate the cause or recover the hash. `bloodc` retains its own `local.` identifiers.

### A controlled source edit

[The release comparison](pi/history.py) checks Thorn 0.3.5, 0.3.6 and 0.3.7 on Linux x64. All three `.build` files report Blood `0.0.2 (#cafc379c)` and the same native digest. All three build scripts mount the same Casket revision at `pkg/casket`. The registry commits differ. The binaries contain 2,322, 2,325 and 2,337 records, respectively.

All **54** source names present in all three tables retain their suffix sets. Of these, 46 are in unchanged files and seven have edits elsewhere in the same file. The remaining function, `thorn.check#6b361855fc50`, has a [one-line edit](https://github.com/anomalyco/thorn/compare/v0.3.6...v0.3.7) in `src/model.blood:105`: the condition gains `&& a.vendor != "go"`. Its 14 candidate trap sites separate into two groups:

| Thorn release | First nine expression IDs | Last five |
| --- | --- | --- |
| 0.3.5 and 0.3.6 | 95, 118, 174, 180, 190, 224, 247, 286, 305 | 460, 491, 512, 525, 537 |
| 0.3.7 | Same | 465, 496, 517, 530, 542 |

The line count stays fixed, and the edit is longer than five bytes. The shift by five fits numbered expression nodes: the receiver, field access, literal, comparison and conjunction. The numbering traversal is still unknown. The stable definition ID argues against full-body hashing. The three comparable private Casket IDs also stay fixed across these releases, which weighs against a workspace-wide digest of all sources.

## Trap records and machine code

The Casket arm64 trap routine at file offsets `0x2cec–0x2cf4` loads a signed 32-bit displacement from the descriptor, adds it to the descriptor address, then loads a 32-bit expression number at `+4`. At `0x5ec7c–0x5ec88`, expression `-2` selects another signed displacement at `+8`, relative to the same base. Both `in %.*s (expr %d)` and `in %.*s at %s` appear in the binaries. The macOS Casket binary also has a diagnostic describing several possible overflow sites and a build without delayed overflow traps.

[The scanner](pi/traps.py) tests every four-byte-aligned pair in ELF `.rodata` or Mach-O `__TEXT,__const`. It accepts the first displacement only if it targets the exact start of a record. These are **candidates**: unrelated constants can match by chance, as suggested by three large negative second words in Thorn Linux. No candidate uses `-2`; `-1` occurs in all four, with its meaning unresolved.

| Image | Candidate pairs | Records referenced / total | `-1` |
| --- | ---: | ---: | ---: |
| Casket Linux | 703 | 210 / 210 | 25 |
| Casket macOS | 1,218 | 281 / 842 | 53 |
| Thorn Linux | 9,865 | 2,337 / 2,337 | 186 |
| Thorn macOS | 12,050 | 2,334 / 2,334 | 209 |

Across all four, `casket.check_roots` has expression numbers 58, 95 and 169, and `casket.render` has 37 and 91. Casket macOS retains a `casket.plain` label with zero matches. Casket links its macOS IR with Clang (`.github/release/build.sh:27`); Thorn explicitly enables `-Wl,-dead_strip` (`scripts/link:13`). Linker retention is a plausible contributor to the difference. These builds do not isolate that variable.

### Casket macOS arm64 observations

Offsets below are file offsets in the pinned image. Add `0x100000000` for the corresponding virtual addresses. On a host with AArch64 GNU binutils, inspect raw instructions with `objdump -D -b binary -m aarch64 --start-address=0x3b098 --stop-address=0x3b100 casket-macos-arm64`.

- **Strings.** At `0x3b0b4–0x3b0e4`, each operand supplies three 64-bit words. A signed comparison of word 2 with `0xa000000000000000` selects inline data when the high byte is `0x80..0x9f`. In that branch the pointer is the object's address and `ubfx #56,#5` yields the length. Otherwise words 0 and 1 give the pointer and length. This fits a 24-byte representation with up to 23 inline bytes. The full ownership and capacity flags remain unknown.
- **Zero search.** At `0x3ce84`, lengths above 127 branch to `ldp q0,q1`, two bytewise `cmeq` operations against zero, mask reduction with `and` and `addp`, then `rbit` and `clz`. This path tests 32 bytes together. The short path calls a helper at `0x12b40`. The instructions cannot distinguish an intrinsic from automatic vectorization.
- **Typed failures.** At `0x3d458`, the caller places `sp` in `x8` before a call, reads a byte at `[sp]` with `ldrb`, branches on its value and loads payload data starting at `+8` for tag 1. This fits an indirect tagged result at the `cli.main`/`dispatch` boundary. It does not establish tag ordering or layout for all `fails` types.

### A public C ABI pair

Thorn `build.sh:39` pins [PsychoScript](https://github.com/anomalyco/psychoscript/tree/792cf61ad96db5a7bfc3074b80e8f5ce043b7b0d/blood/psychoscript), with 45 additional Blood files outside the three-project counts. `src/abi.blood:398–399` exports `ps__inner_eval(rt: u64, source: [u8], mut out_buf: [u8]) -> i64`. The C counterpart in `c/host_trampoline.c:949,1002` takes `uint64_t`, `const uint8_t *`, `size_t`, `uint8_t *`, `size_t`. Both slices expand to pointer/length pairs, with mutability reflected in C. The C guard at lines 936–989 saves and restores a thread-local jump target around exports. Its comments describe the `--cdylib` runtime overriding weak definitions of `__blood_export_jmp` and `__blood_export_err`.

## Inputs and compiler pipeline

| Pinned source | `.blood` files | Top-level functions | With `needs` | With `fails` |
| --- | ---: | ---: | ---: | ---: |
| [bpack](https://github.com/anomalyco/bpack/tree/a4d2b79290c24c6a9cd91a9be79a07276f36d039) | 23 | 127 | 71 | 96 |
| [Thorn](https://github.com/anomalyco/thorn/tree/4ae69b100bd3e979ff03b4ca74a9951a1684a3f8) | 36 | 249 | 171 | 154 |
| [Casket](https://github.com/anomalyco/casket/tree/2dc1267975c26dcd78a2da62bdadfa6eb940063d) | 13 | 53 | 35 | 26 |

The index includes tests, examples and manifests in file counts. It reads column-one function headers, including dotted receiver names, and skips nested service and layer methods. It infers `assembly` for `apps/assembly/dns.blood` from its package because that file omits `namespace`. This is a source inventory; indexing a function does not check its body.

1. **Load.** `blood load .` reads a workspace. `Workspace.members` includes directories or globs; each `package.blood` describes a `Package` with a name, optional `src`, `entry`, `deps`, `caps` and `ffi`. Casket's `cli/package.blood` names `casket` although its sources live in `lib/`. Thorn's `src/package.blood` specifies a dependency path and `allow_ffi` separately from its own `thorn_*` symbol list.
2. **Select the standard store and entry.** `casket/.github/release/build.sh:5-20` uses a private Blood 0.0.2 seed, runs `blood build --std-store DIR` in a standard-only workspace, exports `BLOOD_STD_STORE`, then builds `cli.main` via `Makefile:6-11`. Thorn's two public `.build` files identify Blood `0.0.2 (#cafc379c)`. bpack's `build.sh` targets 0.0.3; `thorn.js:1-20` pins 0.0.4 and needs additional private modules.
3. **Emit and link.** `blood build thorn_cli.main --target aarch64-apple-darwin --emit-ir -o DIR` emits LLVM IR. `thorn/scripts/macos:23-41` checks `entry:` and `target:` in `MANIFEST.txt`, runs `bootstrap.sh` with a link driver and collects `blood0`. `bpack/build.sh:15-22` reads `cflags:` from the manifest, compiles each `.ll` and links statically. Casket's release script links Darwin shards directly with Clang. These consumers expose the handoff but leave the optimizer, store encoding and shard boundaries unknown.
4. **Test.** `bpack/README.md:131` invokes `blood test apps/assembly/engine_tests.blood`. That file has six named `test "…" { … }` blocks with assertions, temporary fixtures and typed failures. Automatic discovery and isolation rules are unknown.

## Source semantics

The following are observations and interpretations of caller code. Only the [local subset](README.md#evidence-and-limits) is implemented.

- **Bindings and ownership.** `bpack/apps/assembly/reference.blood:3-18` reassigns plain `let` bindings. `unpack.blood:221-233` passes `mut stage` and `move d` to `append_layer`, which pushes `move d` into the caller's stage. Casket's `lib/darwin.blood:16-41` similarly mutates an ancestor vector. This supports writable arguments and explicit transfers. `bloodc` still requires `let mut` for reassignment and lacks write-through parameters, moves and ownership checking.
- **Records and patterns.** Casket `lib/model.blood:3-50` uses `@derive(std.Json)`, default fields and partial constructors. bpack `apps/assembly/tree.blood:81` destructures `move tree`; `unpack.blood:103-118` combines alternatives with `|` and ignores payloads with `..`. Thorn `src/api.blood:99` declares `Step.label` with an explicit receiver. Uses of `Vec<T>` and `Map<K,V>` do not determine generic declaration rules.
- **Effects.** In Thorn, `Machine = { Runtime, Events }` (`src/native.blood:31-33`). The CLI supplies `Renderer` inside `provide` (`cli/main.blood:4-8`); a worker provides `Spool` around `run_step`, then the parent replays `Events.emit` (`src/scheduler.blood:15-32,91-110`). This is evidence for scoped handler selection. It does not determine dispatch strategy. The workers use native processes; the typed closures in `src/catalog.blood:71` and bpack `registry.blood:82` are sort callbacks.
- **Failures and control flow.** Casket `lib/copy.blood:30-37` catches `std.os.Errno` and uses `fail` to translate it. `lib/supervise.blood:11-18` returns the value of `break if …` from a tail `loop`. bpack `apps/assembly/run.blood:100-109` combines `?? return false`, `try` assigned to an `Option<Vec<u8>>`, `.None` and postfix `?`. Local `bloodc` supports only valueless `break` and lacks typed failures.
- **Text and numbers.** Thorn `src/model.blood:52-70` and Casket `lib/darwin.blood:10-23` support the interpretation of `.len` as byte length, `.byte(i)` as `u8`, and `lo..hi` as half-open. Thorn `cli/render.blood:155` nests quoted interpolations inside `${…}`; the local string parser does not evaluate interpolation. Casket `lib/supervise.blood:22` and `lib/copy.blood:26` use `i16` and `u16` beyond the local widths. Manual overflow guards cannot establish compile-time refinement or trap rules.
- **Splitting and escaping.** Casket `lib/plan.blood:11–17` and Thorn `src/link.blood:69–75` reject empty path components by iterating over `std.text.split` and `.split` respectively. bpack `apps/assembly/reference.blood:21–38` separately rejects an empty port after `:`. These checks motivate retaining leading, interior and trailing empty fields. `apps/assembly/engine_tests.blood:17–19` exercises `$$X` expansion inside a Dockerfile word, supporting `$$` as one literal dollar in Blood source. Empty separators are unspecified.
- **Foreign calls.** Thorn `cli/render.blood:5` binds `status(row: [u8])` to `thorn_status(const char *s, size_t n)` in `native/cli.c:12`. `src/native.blood:5` binds `Option<str>` to a nullable `const char *` in `native/host.c:116-134`. These pairs suggest pointer/length and nullable string conversions at the C boundary. They do not establish internal layouts. Casket `lib/native.blood:21-52` shows `...mode`, symbol aliases, `fails` and per-method `@target`; `lib/copy.blood:5-20` combines `@repr(C)`, `@derive(Copy)` and a target list.

## Reproduce

From `compiler/`, use Python 3.10+, Git and a local `bloodc` build. The three clones must contain the commits above. For a fresh checkout:

```sh
mkdir -p target/reference
for project in bpack thorn casket; do
    git clone "https://github.com/anomalyco/$project.git" "target/reference/$project"
done
cargo build --release --offline
python3 -B pi/corpus.py target/reference target/releases --fetch --index target/blood-index.json
python3 -B pi/history.py target/reference target/releases --fetch
python3 -B pi/coverage_probe.py target/reference
python3 -B pi/test_corpus.py
```

`--fetch` downloads missing public release files and checks pinned SHA-256 digests. Omit it for an offline run. Add `--verify-shards` to `corpus.py` to test the ELF order with the system `libxxhash` (requires `XXH3_64bits`). The probes read Git objects and binary sections without executing upstream scripts or binaries. The optional index maps each qualified source name to file, line, signature, effect lists and release IDs.

`coverage_probe.py` checks all 429 functions individually, adding an empty `main` when needed. It excludes apparent successes containing unimplemented interpolation. With the same probe, standalone successes increased from 8 to 15. Missing sibling definitions count as blockers here.

`corpus.py` groups verbatim functions with their dependencies and checks **65 outputs from 20 functions** in the local VM. Add `--cross-check` to build and run the same local wrappers with Rust and Node. All three backends produced the expected results:

| Project | Functions | Cases |
| --- | --- | ---: |
| bpack | `can_start`, `valid_tag`, `registry`, `literal` | 17 |
| Thorn | `hexval`, `hexbyte`, `word`, `valid_hash`, `github_name`, `release_file`, `record_id`, `valid_version`, `named`, `leaf`, `valid_module`, `relative`, `numeric` | 33 |
| Casket | `plain`, `relative`, `absolute` | 15 |

Expected outputs come from reading the functions. There was no upstream compiler run to compare against, and the complete applications require unsupported language features and libraries.
