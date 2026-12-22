use bloodc::{compile, quickjs};
use std::io::Write;
use std::process::{Command, Stdio};

fn run(source: &str, input: &str) -> Result<String, String> {
    let js = quickjs::javascript(&compile(source)?)?;
    let mut child = Command::new("node")
        .args(["--input-type=commonjs", "-"])
        .env("TEST_INPUT", input)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("Node is required to test JavaScript output");
    writeln!(
        child.stdin.take().unwrap(),
        "const main = {js}; process.stdout.write(main(process.env.TEST_INPUT));"
    )
    .unwrap();
    let result = child.wait_with_output().unwrap();
    if result.status.success() {
        Ok(String::from_utf8(result.stdout).unwrap())
    } else {
        Err(String::from_utf8_lossy(&result.stderr).into_owned())
    }
}

#[test]
fn examples() {
    let find = include_str!("../examples/find.blood");
    assert_eq!(run(find, &format!("{}fn", "x".repeat(31))).unwrap(), "31\n");
    assert_eq!(run(find, "🌱fn").unwrap(), "4\n");
    assert_eq!(run(find, "").unwrap(), "0\n");
    assert_eq!(
        run(include_str!("../examples/fibonacci.blood"), "").unwrap(),
        "144\n"
    );
    assert_eq!(
        run(include_str!("../examples/records.blood"), "a\nb").unwrap(),
        "2\n"
    );
}

#[test]
fn values_are_not_source_code() {
    let src = r#"fn main() needs { Output } {
        println("λ🌱\0\"; throw 1; //")
        println(input() == "hello")
        println(18446744073709551615u64)
        println(0u32.trailing_zeros())
        println(-8i32.trailing_zeros())
        println(-8i32.count_ones())
        println(18446744073709551615u64.count_ones())
        println(false && input()[99] == 4)
    }"#;
    assert_eq!(
        run(src, "hello").unwrap(),
        "λ🌱\0\"; throw 1; //\ntrue\n18446744073709551615\n32\n3\n29\n64\nfalse\n"
    );
}

#[test]
fn runtime_reports_location_and_stops() {
    for (statement, trap) in [
        ("255u8 + 1", "integer_overflow"),
        ("1 / 0", "division_by_zero"),
        ("1u32 << 32", "shift_out_of_bounds"),
        ("input()[0]", "bounds_check"),
        ("std.simd.u8x32.load(input(), 0)", "bounds_check"),
        ("assert(false)", "assertion_failed"),
        ("loop {}", "step_budget_exceeded"),
        ("main()", "host_depth_limit"),
    ] {
        let src = format!("fn main() {{\n{statement};\n}}");
        let err = run(&src, "").unwrap_err();
        assert!(
            err.contains(&format!("blood trap: {trap} in main at line 2")),
            "{err}"
        );
    }
}

#[test]
fn str_slice_matches_utf8_byte_ranges() {
    let src = r#"fn main() needs { Output } {
        let s = input()
        let head = s.slice(0, 1)
        println(head)
        println(s.slice(1, 3))
        println(s.slice(3, 4))
        println(s.slice(4, 4).len())
        println(head == "a")
        println(s.slice(0, 4).slice(1, 3))
        println(s.slice(0, s.len()).len())
    }"#;
    assert_eq!(run(src, "aλb").unwrap(), "a\nλ\nb\n0\ntrue\nλ\n4\n");
    for (range, trap) in [
        ("0, 5", "bounds_check"),
        ("4, 1", "bounds_check"),
        ("2, 4", "utf8_boundary"),
        ("0, 2", "utf8_boundary"),
        ("2, 2", "utf8_boundary"),
    ] {
        let source = format!("fn main() {{\ninput().slice({range});\n}}");
        let err = run(&source, "aλb").unwrap_err();
        assert!(
            err.contains(&format!("blood trap: {trap} in main at line 2")),
            "{range}: {err}"
        );
    }
}

#[test]
fn byte_ranges_and_text_helpers() {
    let source = r#"namespace sample
    pub fn main() needs { Output } {
        let s = input()
        for i in 0..s.len {
            if !std.text.is_ascii_digit(s.byte(i)) { continue }
            print(s[i..i+1])
        }
        println(std.text.find_byte_in(s, 0, s.len, '!'))
    }"#;
    assert_eq!(run(source, "xλ2!3").unwrap(), "234\n");
    assert_eq!(run(source, "").unwrap(), "0\n");
}

#[test]
fn split_views_preserve_empty_fields_and_utf8() {
    let src = r#"fn main() needs { Output } {
        let fields = std.text.split(input(), "λ")
        print(fields.len())
        for field in fields { print("["); print(field); print("]") }
        println(fields[fields.len - 1].clone())
        assert("αβ".contains("β") && !"αβ".ends_with("α"))
    }"#;
    assert_eq!(run(src, "λαλλβ").unwrap(), "4[][α][][β]β\n");
    assert_eq!(run(src, "").unwrap(), "1[]\n");
    for (body, trap) in [
        (r#"input().split("");"#, "empty_separator"),
        (r#"input().split(",")[1];"#, "assertion_failed"),
    ] {
        let source = format!("fn main() {{ {body} }}");
        assert!(run(&source, "").unwrap_err().contains(trap));
    }
}

#[test]
fn fallthrough_bounds_are_local_to_the_guard() {
    let safe = include_str!("../pi/examples/count.blood");
    let js = quickjs::javascript(&compile(safe).unwrap()).unwrap();
    assert!(!js.contains("s.push(read("));
    assert_eq!(run(safe, "hello\n🌱\n").unwrap(), "2\n");
    let vector = "fn main() { let d=input(); let i=0; if i + 32 <= d.len() {let v=std.simd.u8x32.load(d,i)} }";
    let js = quickjs::javascript(&compile(vector).unwrap()).unwrap();
    assert!(!js.contains("s.push(read("));
    assert_eq!(run(vector, "short").unwrap(), "");
    for body in [
        "if i < d.len() { i=9; let n=d[i] }",
        "if i < d.len() { d=\"\"; let n=d[i] }",
        "if i < d.len() { let n=std.simd.u8x32.load(d,i) }",
        "if i < d.len() { i=2 }; let n=d[i]",
    ] {
        let source = format!("fn main() {{let mut d=input(); let mut i=0; {body} }}");
        assert!(run(&source, "a").unwrap_err().contains("bounds_check"));
    }
}

#[test]
fn lone_surrogate_input_traps_instead_of_throwing_uri_error() {
    let js =
        quickjs::javascript(&compile("fn main() needs { Output } { print(input()) }").unwrap())
            .unwrap();
    let mut child = Command::new("node")
        .args(["--input-type=commonjs", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("Node is required to test JavaScript output");
    writeln!(
        child.stdin.take().unwrap(),
        "const main = {js}; main('\\ud800');"
    )
    .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(!result.status.success());
    let stderr = String::from_utf8_lossy(&result.stderr);
    assert!(stderr.contains("blood trap: utf8_boundary"), "{stderr}");
    assert!(!stderr.contains("URIError"), "{stderr}");
}
