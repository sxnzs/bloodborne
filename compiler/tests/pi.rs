use bloodc::{compile, quickjs::pi_script};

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
