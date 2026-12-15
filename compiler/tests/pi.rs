use bloodc::{compile, quickjs::pi_script};
use serde_json::json;
use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn line_count_matches_records_within_the_vm_budget() {
    let program = r#"fn main() needs { Tools, Output } { println(line_count(search("x", "."))) }"#;
    for input in [
        String::new(),
        "a\nb".to_string(),
        "λ\n".repeat(11),
        "\n".repeat(31),
        "\n".repeat(32),
        "\n".repeat(65_536),
        "x".repeat(65_536),
        "a\nb\n\nc\n".repeat(8192),
    ] {
        let mut vm = Command::new(env!("CARGO_BIN_EXE_bloodc"))
            .args(["pi-vm", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdin = vm.stdin.take().unwrap();
        writeln!(stdin, "{}", json!([program, ["bgrep"]])).unwrap();
        writeln!(stdin, "{}", json!(input)).unwrap();
        drop(stdin);
        let output = vm.wait_with_output().unwrap();
        assert!(output.status.success());
        let text = String::from_utf8(output.stdout).unwrap();
        let expected = json!({"output":format!("{}\n", input.lines().count())});
        assert_eq!(text.lines().nth(1).unwrap(), expected.to_string());
    }
}

#[test]
fn tool_effects_are_transitive_and_isolated_to_pi() {
    let program = r#"fn count() -> str needs { Tools } { fields(files(".", "."), "END { print NR }") }
fn main() needs { Tools, Output } { print(count()) }"#;
    assert!(compile(program).is_err());
    assert!(pi_script(program).is_ok());
    let missing = program.replace("Tools, Output", "Output");
    assert!(pi_script(&missing).unwrap_err().contains("needs { Tools }"));
    let missing = program.replace("Tools, Output", "Tools");
    assert!(
        pi_script(&missing)
            .unwrap_err()
            .contains("needs { Output }")
    );
}

#[test]
fn tool_calls_are_typed_and_restricted() {
    for (expr, reason) in [
        ("pi.bash(\"pwd\")", "unknown Pi Blood tool"),
        ("pi.pipe_bdu(\"test\")", "filesystem path"),
        ("pi.pipe_read(\"test\")", "filesystem path"),
        ("pi.pipe_bjq()", "text to pipe"),
        ("pi.bgrep(1)", "expected Str"),
        ("pi.bgrep(true)", "expected Str"),
    ] {
        let src = format!("fn main() needs {{ Tools }} {{ let result = {expr} }}");
        let err = pi_script(&src).unwrap_err();
        assert!(err.contains(reason), "{expr}: {err}");
    }
    let args = vec!["\"x\""; 65].join(",");
    assert!(
        pi_script(&format!(
            "fn main() needs {{ Tools }} {{ pi.bfd({args}); }}"
        ))
        .unwrap_err()
        .contains("too many tool arguments")
    );
}

#[test]
fn pi_example_compiles_without_host_io() {
    let program = include_str!("../pi/examples/survey.blood");
    assert!(pi_script(program).is_ok());
    assert!(compile(program).is_err());
}

#[test]
fn pi_read_helpers_emit_read_requests_and_enforce_allowlist() {
    let program = r#"fn main() needs { Tools, Output } {
    print(read_file("a.txt"))
    print(read_lines("a.txt", "2", "3"))
}"#;
    let mut denied = Command::new(env!("CARGO_BIN_EXE_bloodc"))
        .args(["pi-vm", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    writeln!(
        denied.stdin.take().unwrap(),
        "{}",
        json!([program, ["bgrep"]])
    )
    .unwrap();
    let denied_out = denied.wait_with_output().unwrap();
    assert!(!denied_out.status.success());
    assert!(
        String::from_utf8(denied_out.stderr)
            .unwrap()
            .contains("Blood capability denied: read")
    );

    let mut vm = Command::new(env!("CARGO_BIN_EXE_bloodc"))
        .args(["pi-vm", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = vm.stdin.take().unwrap();
    writeln!(stdin, "{}", json!([program, ["read"]])).unwrap();
    writeln!(stdin, "{}", json!("line1\n")).unwrap();
    writeln!(stdin, "{}", json!("line2\n")).unwrap();
    drop(stdin);
    let output = vm.wait_with_output().unwrap();
    assert!(output.status.success());
    let lines: Vec<&str> = std::str::from_utf8(&output.stdout)
        .unwrap()
        .lines()
        .collect();
    assert_eq!(
        lines[0],
        json!({"tool": "read", "piped": false, "args": ["a.txt"]}).to_string()
    );
    assert_eq!(
        lines[1],
        json!({"tool": "read", "piped": false, "args": ["a.txt", "2", "3"]}).to_string()
    );
    assert_eq!(lines[2], json!({"output": "line1\nline2\n"}).to_string());
}
