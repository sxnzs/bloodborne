# bloodc

`bloodc` is an independent experimental compiler for a subset of [Blood](https://blood-lang.org/), reconstructed from public examples, application sources, and release metadata. The earlier TypeScript fork described in [BLOOD.md](../BLOOD.md) uses it to run programs in a bounded VM and build trusted native tools.

Anomaly's upstream compiler, standard library source, and conformance suite were not available for comparison. The [bpack, Thorn, and Casket investigation](RECONSTRUCTION.md) records the source revisions, binary observations, and runnable checks.

## Try it

Run these commands from the `compiler/` directory:

```sh
cargo build --release --offline
export PATH="$PWD/target/release:$PATH"
bloodc check examples/find.blood
bloodc ir examples/find.blood
printf 'abcfn' | bloodc run examples/find.blood
bloodc build examples/find.blood -o target/find
printf 'abcfn' | target/find
```

Both runs print `3`, a UTF-8 byte offset. `find` returns the input length on a miss. To see the generated Rust before native compilation, use `bloodc emit-rust examples/find.blood`. Building executables requires `rustc` and a system linker. The executables do not need `bloodc`.

For trusted programs, `bloodc emit-lib FILE` writes standalone Rust library source. Compile it with `rustc --edition=2024 -Funsafe-code -C overflow-checks=yes -O --crate-type=rlib`. Its `run(input: &str, steps: usize) -> Result<String, &'static str>` starts fresh each time, returns only complete output, and reports a trap instead of exiting. The caller bounds the input and supplies the instruction budget. The 64-frame and 64 KiB output limits still apply. This is a local Rust interface, not the official Blood ABI or a sandbox for generated code.

The local integer method `count_ones()` counts set bits in the receiver's declared width and returns a `u64`. For example, `-8i32.count_ones()` is 29. The [reader](../packages/agent/blood/bread.blood) uses it on a 32-byte comparison mask.

OpenCode's `execute` can call the bounded bytecode VM without giving Blood source access to the shell, filesystem, network or native compiler:

```js
return await tools.blood.run({
  source: "fn main() needs { Output } { println(input().len()) }",
  input: "λ"
})
```

This returns `"2\n"`. To compile once and run independent inputs, use:

```js
return await tools.blood.batch({
  source: "fn main() needs { Output } { print(input().len()) }",
  inputs: ["", "λ", "a\0b"]
})
```

This returns `{ outputs: ["0", "2", "3"] }`. Both tools use `bloodc batch -` with byte-length frames on stdin, never argv or environment data. A request accepts 1 to 16 inputs. Source and combined inputs each have a 32 KiB limit. Each input gets fresh VM state and one million steps. The bridge allows four simultaneous processes, five seconds per request, and 64 KiB of combined output. A trap returns the failing input index without partial results. The original `bloodc vm -` CLI still takes `BLOOD_INPUT`. Both VM entrypoints require stdin. OpenCode still uses JavaScript to orchestrate tools.

## Pi Code Mode

This section describes an earlier local bridge for Pi Code Mode. It is separate from Bloodborne's native `blood` tool and Hunt Mode. Neither upstream Pi nor Blood provides this bridge.

With the bridge installed, run `/reload`, then put `// blood` on its own line at the start of a **Code Mode script**, after any `// @options:` line. The bridge calls `bloodc emit-pi -` and runs the generated JavaScript in Pi's QuickJS sandbox. Unmarked JavaScript runs as usual.

```rust
// blood
fn main() needs { Tools, Output } {
    let hits = search("fn main", "examples")
    print(fields(hits, "END {print NR}"))
}
```

[Blood helpers](pi/tools.blood) compose the five guarded tools. [The survey](pi/examples/survey.blood) uses all five. For custom flags pass literal strings to `pi.bgrep`, `pi.bfd`, `pi.bdu`, `pi.bjq` or `pi.bawk`. Use `pi.pipe_bgrep(data, ...)`, `pi.pipe_bjq(data, ...)` or `pi.pipe_bawk(data, ...)` to supply stdin. Each caller must declare `Tools`. No-match searches return an empty string. Other failures, including truncated results, stop the script. The host caps source at 64 KiB and scripts at 32 tool calls, each with a 30 second timeout. Piped text is visible in command history. Use JavaScript for other Pi tools, parallel calls or persistent state.

To test the installed bridge locally, run `node pi/verify.mjs /absolute/path/to/pi-coding-agent` from this repository. This uses an in-memory session and no model call.

For a pure program without tool access, JavaScript can still send source to the bounded VM:

```js
const result = await tools.bloodc({
  args: ["vm", "-"],
  stdin: "fn main() needs { Output } { println(6 * 7) }"
})
return result.output
```

For a reusable function, `bloodc emit-js pi/examples/count.blood` compiles to a JavaScript expression that takes a string and returns the program's printed text. The target uses UTF-8 byte indexing, BigInt arithmetic, a million instruction steps and up to 64 call frames. It removes index checks on straight-line paths guarded by `i < data.len()` or `i + 32 <= data.len()`, invalidating the proof on reassignment or a control flow join. Pi keeps its QuickJS sandbox and tool permissions.

## Evidence and limits

| Evidence | Implemented interpretation |
| --- | --- |
| [bgrep prefilter](https://blood-lang.org/bgrep), `apps/bgrep/prefilter.blood` | `simd<u8, 32>`, load, splat, lane equality, mask intersection, bitmask, `to_u64`, `trailing_zeros`. The example uses strings as byte buffers. Lane semantics, not a promise of hardware vectorization. |
| [bdu scan](https://blood-lang.org/bdu), [bawk plans](https://blood-lang.org/bawk) | `priv fn`, typed parameters, `->`, `needs`, constants, integer suffixes, `if` expressions, mutation, loops, early return and tail values. |
| [bjq planner](https://blood-lang.org/bjq), [bfd traversal](https://blood-lang.org/bfd) | Dotted names, `loop`, `break` and semicolon conventions. Not their structs, generics, moves, patterns, closures or concurrency. |
| [Application source probes](pi/corpus.py) | Twenty unmodified functions run with local wrappers over 65 cases. Single-file `namespace`, `pub` and `priv` are accepted without enforcing package visibility. `for i in lo..hi` and `for i: u64 in lo..hi` evaluate both `u64` bounds once, increment on `continue` and exclude `hi`. |
| [Local binary observations](artifacts/verify/macho-evidence.json) | The five macOS executables contain 5,864 `__TEXT,__blood_blame` records in total. Each table is sorted by a 12-digit hexadecimal suffix. 204 identical `std.` records occur in all five. This does not establish the upstream hash algorithm, calling convention, exact trap semantics or source grammar. |

On an Apple silicon Mac, run `python3 pi/probe.py` to inspect the Mach-O sections of the five releases in `~/.local/bin` without executing them. Local macOS builds reproduce the observed sorted, NUL-terminated `__TEXT,__blood_blame` record format. The `local.` prefix and 48-bit FNV-derived IR fingerprints identify this compiler's records, not recovered upstream IDs.

The [prefilter example](examples/prefilter.blood) reconstructs the published candidate loop with a new scalar tail and validation function. It searches for `blood` even when several earlier candidates have matching first and last bytes.

`s.len`, `s.byte(i)` and `s[a..b]` lower to the same operations as `s.len()`, `s[i]` and `s.slice(a, b)`. Single quotes denote one byte, e.g. `'a'` or `'\n'`. [Local text helpers](std/text.blood) implement `std.text.is_ascii_digit`, `is_ascii_lower`, `is_ascii_alnum` and `find_byte_in(s, start, end, needle)`. The last searches `[start, end)` and returns `end` on a miss. These functions run under the same instruction budget as the caller.

Strings support `.starts_with`, `.ends_with`, `.contains` and `.clone()`. Cloning retains the immutable string value. `$$` produces a literal dollar. `$name` and `${expr}` interpolation remain unsupported. `s.split(sep)` and `std.text.split(s, sep)` create a view of the two strings. `for field in view` scans forward, including empty fields. `view.len()` and `view[i]` rescan from the start under the instruction budget. Empty separators trap with `empty_separator`, and an out-of-range field triggers `assertion_failed`. These are local choices. There is no general `Vec` type.

`input()`, `print`, `println`, `assert`, the `Output` effect and CLI spelling are local conventions. `input()` returns immutable text supplied by the host. Output must be declared by every caller. Types include `str`, `bool`, `()`, `u8`, `u32`, `u64`, `i32`, `i64` and the vector above. Unsuffixed integers use the expected integer type when available, otherwise `u64` for positive literals and `i64` for negative literals. Use explicit suffixes for mixed expressions. Indexing returns a byte. Locals are immutable unless declared `let mut`.

The front end collects signatures before lowering bodies, checks calls, types, effects and control flow, and verifies stack heights at joins. The VM and native generator consume the same IR. `bloodc emit-js` emits a JavaScript function for hosts with BigInt and typed arrays. Full refinement inference, incremental compilation, Wasm, the official ABI, package system, and rebuilding the five upstream applications are outside this subset.

## Verify

Run `cargo test --offline` with Rust and Node installed. Native tests build and run temporary programs, compare byte offsets on both sides of 32-byte boundaries and validate traps. `scripts/verify` also checks formatting, Clippy and the line counter against installed `bgrep` when available.
