use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

const COMPILER: &str = env!("CARGO_BIN_EXE_bloodc");

fn pipe(mut command: Command, data: &str) -> Output {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(data.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn vm(source: &str, data: &str) -> Output {
    let mut command = Command::new(COMPILER);
    command.args(["vm", "-"]).env("BLOOD_INPUT", data);
    pipe(command, source)
}

fn ok(result: Output) -> String {
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout).unwrap()
}

fn native(source: &str, path: &Path) {
    let mut command = Command::new(COMPILER);
    command.args(["build", "-", "-o"]).arg(path);
    ok(pipe(command, source));
}

#[test]
fn prefilter_rejects_false_candidates() {
    let source = include_str!("../examples/prefilter.blood");
    for i in [0, 1, 5, 12, 26, 27, 28, 31, 32, 33, 55, 63, 128] {
        for rest in ["blood", "bzzzd", "bxxxdλblood", "bloodblood"] {
            let data = format!("bzzzd{}{rest}{}", "b".repeat(i), "d".repeat(32));
            let offset = data.find("blood").unwrap_or(data.len());
            assert_eq!(ok(vm(source, &data)), format!("{offset}\n"));
        }
    }
}

#[test]
fn native_and_vm_match_on_lane_boundaries() {
    let source = include_str!("../examples/find.blood");
    let dir = std::env::temp_dir().join(format!("bloodc-lanes-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("find fn");
    native(source, &path);
    for i in [0, 1, 7, 30, 31, 32, 33, 63, 64, 100] {
        for rest in ["fn", "fn λ fn", "f", ""] {
            let data = format!("{}{rest}", "x".repeat(i));
            let expected = format!("{}\n", data.find("fn").unwrap_or(data.len()));
            assert_eq!(ok(vm(source, &data)), expected);
            assert_eq!(ok(pipe(Command::new(&path), &data)), expected);
        }
    }
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn library_calls_have_independent_budgets_output_and_traps() {
    let dir = std::env::temp_dir().join(format!("bloodc-library-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("library");
    let mut emit = Command::new(COMPILER);
    emit.args(["emit-lib", "-"]);
    let source = ok(pipe(
        emit,
        r#"fn main() needs { Output } {
        print(input())
        assert(input().len() > 0)
    }"#,
    ));
    let driver = r#"
fn main() {
    assert_eq!(run("test", 1), Err("step_budget_exceeded"));
    assert_eq!(run("", 100), Err("assertion_failed"));
    assert_eq!(run(&"x".repeat(65537), 100), Err("host_memory_limit"));
    assert_eq!(run("a\0λ", 100).unwrap(), "a\0λ");
    assert_eq!(run("next", 100).unwrap(), "next");
}"#;
    let mut rustc = Command::new("rustc");
    rustc
        .args(["--edition=2024", "-Funsafe-code", "-Dwarnings", "-o"])
        .arg(&path)
        .arg("-");
    ok(pipe(rustc, &(source + driver)));
    ok(Command::new(path).output().unwrap());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn native_and_vm_share_control_flow_and_traps() {
    let source = r#"fn rec(n:u64) -> u64 {
        if n == 0 { return 1 }
        n * rec(n - 1)
    }
    fn show(s:str) needs { Output } {println(s)}
    fn main() needs { Output } {
        let mut i:u32 = 0
        loop {
            i += 1
            if i == 2 { continue }
            if i > 3 { break }
            print(i)
        }
        show("::λ\"\\{}")
        println(rec(6))
        println(true || 42 / 0 == 2)
        println(false && input()[999] == 0)
        println(1u64 << 63)
        println(-8i32.count_ones())
        println(18446744073709551615u64.count_ones())
        println(-9i32 / 2)
        println(input()[0])
    }"#;
    let dir = std::env::temp_dir().join(format!("bloodc-flow-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("program");
    native(source, &path);
    for result in [vm(source, "λ"), pipe(Command::new(&path), "λ")] {
        assert_eq!(
            ok(result),
            "13::λ\"\\{}\n720\ntrue\nfalse\n9223372036854775808\n29\n64\n-4\n206\n"
        );
    }
    for result in [vm(source, ""), pipe(Command::new(&path), "")] {
        assert_eq!(result.status.code(), Some(101));
        let msg = String::from_utf8_lossy(&result.stderr);
        assert!(
            msg.contains("bounds_check") && msg.contains("main"),
            "{msg}"
        );
    }
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn str_slice_borrows_and_checks_utf8_boundaries() {
    let source = r#"fn main() needs { Output } {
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
    let dir = std::env::temp_dir().join(format!("bloodc-slice-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("slice");
    native(source, &path);
    for result in [vm(source, "aλb"), pipe(Command::new(&path), "aλb")] {
        assert_eq!(ok(result), "a\nλ\nb\n0\ntrue\nλ\n4\n");
    }
    fs::remove_file(path).unwrap();
    for (range, trap) in [
        ("0, 5", "bounds_check"),
        ("4, 1", "bounds_check"),
        ("2, 4", "utf8_boundary"),
        ("0, 2", "utf8_boundary"),
        ("2, 2", "utf8_boundary"),
    ] {
        let src = format!("fn main() needs {{ Output }} {{\nprintln(input().slice({range}))\n}}");
        let result = vm(&src, "aλb");
        let msg = String::from_utf8_lossy(&result.stderr);
        assert_eq!(result.status.code(), Some(101), "{range}: {msg}");
        assert!(
            msg.contains(trap) && msg.contains("main") && !msg.contains("panicked"),
            "{range}: {msg}"
        );
    }
    let trap_source = "fn main() needs { Output } { println(input().slice(0, 2)) }";
    let trap_path = dir.join("slice-trap");
    native(trap_source, &trap_path);
    let result = pipe(Command::new(&trap_path), "aλb");
    let msg = String::from_utf8_lossy(&result.stderr);
    assert_eq!(result.status.code(), Some(101), "{msg}");
    assert!(
        msg.contains("utf8_boundary") && msg.contains("main") && !msg.contains("panicked"),
        "{msg}"
    );
    fs::remove_file(trap_path).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn range_loops_evaluate_bounds_once_and_continue_at_increment() {
    let source = r#"namespace demo;
    fn bound() -> u64 needs { Output } { print("b"); 4 }
    fn is_ascii_digit(c: u8) -> bool { false }
    pub fn main() needs { Output } {
        let i = 1
        for i: u64 in i..bound() {
            if i == 2 { continue }
            for j in 0..i {
                if j == 2 { break }
                print(j)
            }
        }
        println(i)
        for _ in 4..3 { assert(false) }
        for _ in 0..0 { assert(false) }
        for k in 18446744073709551614..18446744073709551615 { println(k) }
        let s = "λ3\n"
        println(s[0..s.len - 2])
        println(std.text.is_ascii_alnum(s.byte(2)))
        println(is_ascii_digit('3'))
        println(std.text.find_byte_in(s, 1, s.len, '\n'))
        println(std.text.find_byte_in(s, 0, 2, '3'))
    }"#;
    let dir = std::env::temp_dir().join(format!("bloodc-range-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("range");
    native(source, &path);
    for result in [vm(source, ""), pipe(Command::new(&path), "")] {
        assert_eq!(
            ok(result),
            "b0011\n18446744073709551614\nλ\ntrue\nfalse\n3\n2\n"
        );
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn split_views_and_text_search_match_native() {
    let source = r#"fn sep() -> str needs { Output } { print("s"); "λ" }
    fn matches_at() -> bool { false }
    fn main() needs { Output } {
        let mut text = input()
        let parts = text.split(sep())
        text = ""
        println(parts.len())
        println(parts[1].clone())
        for p: str in parts {
            if p == "skip" { continue }
            if p == "stop" { break }
            print("["); print(p); print("]")
        }
        for p in std.text.split("aaaaa", "aa") { print(p.len) }
        println("")
        assert(!matches_at())
        assert("aab".contains("ab") && !"λ".contains("β"))
        assert("λz".starts_with("λ") && "zλ".ends_with("λ"))
        assert(!"λ".starts_with("λλ") && !"x".ends_with("xy"))
        assert("".contains("") && "a".starts_with("") && "".ends_with(""))
        assert("a\0b".contains("\0"))
        println("$$name")
    }"#;
    let dir = std::env::temp_dir().join(format!("bloodc-split-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("split");
    native(source, &path);
    for (input, expected) in [
        ("λéλλskipλ", "s5\né\n[][é][][]001\n$name\n"),
        ("aλstopλb", "s3\nstop\n[a]001\n$name\n"),
    ] {
        assert_eq!(ok(vm(source, input)), expected);
        assert_eq!(ok(pipe(Command::new(&path), input)), expected);
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn text_search_is_metered() {
    let source = r#"fn main() { input().contains("aaaaaaaaaaaaaaaaaaab"); }"#;
    let result = vm(source, &"a".repeat(5000));
    assert_eq!(result.status.code(), Some(101));
    assert!(String::from_utf8_lossy(&result.stderr).contains("step_budget_exceeded"));
}

#[test]
fn bounded_runtime() {
    for (body, trap) in [
        ("255u8 + 1;", "integer_overflow"),
        ("0u64 - 1;", "integer_overflow"),
        (
            "18446744073709551615u64 * 18446744073709551615u64;",
            "integer_overflow",
        ),
        ("1 / 0;", "division_by_zero"),
        ("1u32 << 32;", "shift_out_of_bounds"),
        ("std.simd.u8x32.load(input(), 0);", "bounds_check"),
        (r#"let parts = "abc".split(input())"#, "empty_separator"),
        ("assert(false)", "assert"),
        ("main()", "host_depth_limit"),
        ("loop {}", "step_budget_exceeded"),
        ("loop {println(42)}", "host_memory_limit"),
    ] {
        let result = vm(&format!("fn main() needs {{ Output }} {{\n{body}\n}}"), "");
        let msg = String::from_utf8_lossy(&result.stderr);
        assert_eq!(result.status.code(), Some(101), "{body}: {msg}");
        assert!(
            msg.contains(trap) && msg.contains("main") && !msg.contains("panicked"),
            "{body}: {msg}"
        );
    }
}

#[test]
fn records_and_cli_errors() {
    let src = include_str!("../examples/records.blood");
    for (data, result) in [
        ("", "0\n"),
        ("\n", "1\n"),
        ("hello\n\nworld", "3\n"),
        ("a\nb\n", "2\n"),
    ] {
        assert_eq!(ok(vm(src, data)), result);
    }
    for src in ["", "fn main(){println(42)}", &" ".repeat(32769)] {
        let result = vm(src, "");
        assert_eq!(result.status.code(), Some(1));
        assert!(!result.stderr.is_empty());
        assert!(result.stdout.is_empty());
    }
    let file = std::env::temp_dir().join(format!("bloodc-{}.blood", std::process::id()));
    fs::write(&file, src).unwrap();
    let result = Command::new(COMPILER)
        .arg("build")
        .arg(&file)
        .arg("-o")
        .arg(&file)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert_eq!(fs::read_to_string(&file).unwrap(), src);
    fs::remove_file(file).unwrap();
}

#[test]
fn vm_is_stdin_only() {
    let result = Command::new(COMPILER)
        .args(["vm", "examples/fibonacci.blood"])
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(1));
    assert!(result.stdout.is_empty());
}

fn batch(source: &str, inputs: &[&str]) -> Output {
    let mut data = format!("{}:{}:", source.len(), inputs.len());
    data.push_str(source);
    for input in inputs {
        data.push_str(&format!("{}:{input}", input.len()));
    }
    let mut cmd = Command::new(COMPILER);
    cmd.args(["batch", "-"]).env("BLOOD_INPUT", "must not leak");
    pipe(cmd, &data)
}

#[test]
fn batch_is_framed_isolated_and_atomic() {
    let echo = "fn main() needs {Output} { print(input()) }";
    assert_eq!(ok(batch(echo, &["", "λ\0:", "a\nb"])), "0:4:λ\0:3:a\nb");
    let fail = batch(
        "fn main() needs {Output} { println(input()[0]) }",
        &["ok", ""],
    );
    assert_eq!(fail.status.code(), Some(101));
    assert!(fail.stdout.is_empty());
    assert!(String::from_utf8_lossy(&fail.stderr).contains("input[1]"));
    for malformed in [
        "",
        "1:0:0",
        "3:1:λ2",
        "2:1:λλ:",
        "1:1:λ1:a",
        "0:17:",
        "0:1:0:extra",
        "0:1:999999999999999999999999999:",
    ] {
        let mut cmd = Command::new(COMPILER);
        cmd.args(["batch", "-"]);
        let result = pipe(cmd, malformed);
        assert_eq!(result.status.code(), Some(1));
        assert!(result.stdout.is_empty());
    }
    assert!(!batch(echo, &[&"x".repeat(32768), "x"]).status.success());
    assert!(!batch(echo, &[""; 17]).status.success());
    let big = batch(
        "fn main() needs {Output} {print(input());print(input());print(input())}",
        &[&"a".repeat(16000), &"b".repeat(16000)],
    );
    assert_eq!(big.status.code(), Some(101));
    assert!(big.stdout.is_empty());
}

#[test]
fn generated_arithmetic_matches_the_host() {
    let mut source = String::from("fn main() needs { Output } {\n");
    let mut expected = String::new();
    let mut state = 0x9e37_79b9_u32;
    for _ in 0..60 {
        state = state.wrapping_mul(1664525).wrapping_add(1013904223);
        let n = state;
        let bits = state % 32;
        source.push_str(&format!(
            "println((({n}u32 << {bits}) ^ ({n}u32 >> 3)) & 0xffffff)\n"
        ));
        expected.push_str(&format!("{}\n", ((n << bits) ^ (n >> 3)) & 0xffffff));
    }
    source.push('}');
    assert_eq!(ok(vm(&source, "")), expected);
}
