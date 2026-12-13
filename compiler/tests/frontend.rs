use bloodc::compile;

fn reject(source: &str, message: &str) {
    let err = compile(source).err().expect("unexpected success");
    assert!(
        err.contains(message),
        "{source}: {err:?}, expected {message}"
    );
}

#[test]
fn shipped_examples_typecheck() {
    for source in [
        include_str!("../examples/count-fn.blood"),
        include_str!("../examples/fibonacci.blood"),
        include_str!("../examples/find.blood"),
        include_str!("../examples/prefilter.blood"),
        include_str!("../examples/records.blood"),
    ] {
        compile(source).unwrap();
    }
}

#[test]
fn partial_sources_fail_without_panicking() {
    let source = include_str!("../examples/find.blood");
    for (i, ch) in source.char_indices() {
        let _ = compile(&source[..i]);
        if !ch.is_whitespace() {
            let mut damaged = source.to_owned();
            damaged.remove(i);
            let _ = compile(&damaged);
        }
    }
}

#[test]
fn scopes_and_calls() {
    reject("fn main(){ let n = 1; n = 2 }", "immutable");
    reject("fn main(){ let n = 1; let n = 2 }", "duplicate local");
    reject(
        "fn main(){ if true { let n = 1 }; let z = n }",
        "unknown variable",
    );
    reject("fn main(){ add(true) } fn add(n:u64) {}", "expected U64");
    reject(
        "fn main(){ f(); } fn f()->bool{ if true { return true } }",
        "expected Bool",
    );
    reject(
        "fn main(){ let n = if true { 0 } else { false } }",
        "found Bool",
    );
    reject("fn main(){break}", "not inside loop");
    reject("fn main(){} fn main(){}", "duplicate name");
    reject("fn main(n: u8) {}", "no arguments");
    reject(
        "fn main(){loop {let n = 1 + if true {break} else {0}}}",
        "unbalanced expression",
    );
}

#[test]
fn effects_apply_across_calls() {
    reject(
        "fn main() {\n  println(42)\n}",
        "2:3: call requires needs { Output }",
    );
    reject(
        "fn main() {f()} fn f() needs {Output} {print(1)}",
        "requires needs",
    );
    reject("fn main() needs { Net } {}", "only `Output`");
    reject("fn main(){std.os.read()}", "expected `simd`");
    reject("fn main() {unsafe {}}", "unknown variable");
    compile("fn main() needs { Output } { f() } priv fn f() needs { Output } { println(input()) }")
        .unwrap();
}

#[test]
fn literal_ranges_and_conversions() {
    compile("fn main(){let a:i32=-2147483648; let b=0xffu8; let c:u64=18_446_744_073_709_551_615}")
        .unwrap();
    reject("fn main(){let a:u8=256}", "out of range");
    reject("fn main(){let a:u32=-1}", "out of range");
    reject("fn main(){let a=1i32+1u32}", "expected I32");
    reject("fn main(){let a=\"x\".to_u64()}", "unsupported method");
    reject("fn main(){let a=1 && true}", "expected Bool");
    reject("fn main(){let a=0x}", "invalid integer");
    reject("fn main(){let a=\"x\".slice(0)}", "expected `,`");
    reject("fn main(){let a=\"x\".slice(0, 1, 2)}", "expected `)`");
    reject("fn main(){let a=\"x\".slice(\"a\", 1)}", "expected U64");
    reject("fn main(){let a=1u64.slice(0, 1)}", "unsupported method");
}

#[test]
fn malformed_and_excessively_nested_input() {
    for (source, message) in [
        ("", "missing fn main"),
        ("fn main(){", "end of file"),
        ("fn main(){let a=\"x}", "unterminated"),
        (r#"fn main(){let a="\x"}"#, "invalid string escape"),
        ("fn main(){let a=1 let b=2}", "expected newline"),
        ("fn main(){☃}", "unexpected character"),
        ("fn main() { return; let a=1 }", "unreachable"),
    ] {
        reject(source, message);
    }
    reject(
        &format!(
            "fn main(){{let n={}1{}}}",
            "(".repeat(5000),
            ")".repeat(5000)
        ),
        "nesting limit",
    );
}
