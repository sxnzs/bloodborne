use bloodc::plan::compile;
use serde_json::json;

#[test]
fn branch_references_are_local_and_ordered() {
    let graph = compile(
        r#"fn main() needs { Tools, Output } {
        let data = search("λ", "input.txt")
        let hits = matches(data, "done")
        if hits.len() == 0 { println("none") } else { print(fields(hits, "END {print NR}")) }
    }"#,
    )
    .unwrap();
    assert_eq!(
        graph,
        json!({"version":1,"steps":[
            {"op":"search","path":"input.txt","pattern":"λ"},
            {"op":"filter","input":0,"pattern":"done"},
            {"op":"ifEmpty","input":1,
             "empty":[{"op":"literal","text":"none","newline":true}],
             "nonempty":[{"op":"count","input":1},{"op":"output","input":2,"newline":false}]}
        ]})
    );
}

#[test]
fn refuses_unsupported_syntax_and_missing_effects() {
    for body in [
        r#"print(search("x","../file"))"#,
        r#"print(search("x","-"))"#,
        r#"print(fields(search("x","file"), "other"))"#,
        r#"print(search("x","file")); print("extra")"#,
        r#"while true { print("loop") }"#,
        r#"print(pi.bgrep("x","file"))"#,
        r#"print(matches(missing,"x"))"#,
        r#"let x = search("x","file"); if x.len() == 0 { print(x) } else { print(disk(".")) }"#,
    ] {
        assert!(
            compile(&format!("fn main() needs {{ Tools, Output }} {{ {body} }}")).is_err(),
            "{body}"
        );
    }
    assert!(compile(r#"fn main() needs { Output } { print(search("x","file")) }"#).is_err());
    assert!(compile(&" ".repeat(65537)).is_err());
}

#[test]
fn caps_graph_size_even_across_branches() {
    let program = |n| {
        let mut body = String::from("fn main() needs { Tools, Output } {\n");
        for i in 0..n {
            body.push_str(&format!("let hit{i} = search(\"x\", \"f\")\n"));
        }
        body.push_str("if hit0.len() == 0 { print(search(\"a\",\"f\")) } else { print(search(\"b\",\"f\")) } }");
        body
    };
    assert!(compile(&program(30)).is_ok());
    assert!(compile(&program(31)).is_err());
}
