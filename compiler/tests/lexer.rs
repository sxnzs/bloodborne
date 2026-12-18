use bloodc::lex_reference_lines;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

const COMPILER: &str = env!("CARGO_BIN_EXE_bloodc");

// The trusted scanner is compiled once to native so the differential gate is
// not limited by the VM step budget. User .blood sources are only ever data.
fn build_scanner(name: &str) -> (PathBuf, PathBuf) {
    let dir = std::env::temp_dir().join(format!("bloodc-lexer-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir(&dir).unwrap();
    let binary = dir.join("lexer");
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("bootstrap/lexer.blood");
    let output = Command::new(COMPILER)
        .args(["build"])
        .arg(&source)
        .arg("-o")
        .arg(&binary)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "cannot build trusted scanner: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    (binary, dir)
}

fn scan(binary: &Path, source: &str) -> Output {
    let mut child = Command::new(binary)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(source.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn expected(source: &str) -> String {
    match lex_reference_lines(source) {
        Ok(lines) => format!("{}\n", lines.join("\n")),
        Err(error) => format!("ERR {error}\n"),
    }
}

fn compare(binary: &Path, name: &str, source: &str) -> usize {
    let output = scan(binary, source);
    assert!(
        output.status.success(),
        "{name}: scanner failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let actual = String::from_utf8(output.stdout).unwrap();
    let wanted = expected(source);
    assert_eq!(actual, wanted, "{name}");
    lex_reference_lines(source).map_or(0, |lines| lines.len())
}

fn blood_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths = entries
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "blood"))
        .collect::<Vec<_>>();
    paths.sort();
    out.extend(paths);
}

fn corpus() -> (Vec<(PathBuf, String)>, bool) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut paths = Vec::new();
    for relative in ["examples", "pi", "pi/examples", "bootstrap", "std"] {
        blood_files(&root.join(relative), &mut paths);
    }
    let sibling = root.join("../packages/agent/blood");
    assert!(sibling.join("turn.blood").is_file(), "missing agent corpus");
    let sibling_present = sibling.is_dir();
    blood_files(&sibling, &mut paths);
    paths.sort();
    paths.dedup();
    let files = paths
        .into_iter()
        .map(|path| {
            let source = fs::read_to_string(&path).unwrap();
            (path, source)
        })
        .collect();
    (files, sibling_present)
}

#[test]
fn differential_lexer_matches_rust_on_real_programs() {
    let (binary, dir) = build_scanner("real");
    let (files, sibling_present) = corpus();
    let mut bytes = 0;
    let mut tokens = 0;
    for (path, source) in &files {
        tokens += compare(&binary, &path.display().to_string(), source);
        bytes += source.len();
    }
    eprintln!(
        "differential lexer: {} files, {} bytes, {} tokens, sibling bloodborne={}",
        files.len(),
        bytes,
        tokens,
        if sibling_present {
            "yes"
        } else {
            "no (skipped)"
        }
    );
    assert!(
        files.len() >= 9,
        "expected the local .blood corpus, found {}",
        files.len()
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn differential_lexer_matches_rust_on_edge_and_malformed_input() {
    let (binary, dir) = build_scanner("edges");
    let cases: &[(&str, &str)] = &[
        ("empty", ""),
        ("one newline", "\n"),
        ("two newlines", "\n\n"),
        ("crlf", "a\r\nb\r\n"),
        ("crlf empty line", "a\r\n\r\nb"),
        ("lone carriage return", "a\rb"),
        ("whitespace only", "  \t  "),
        (
            "unicode spaces",
            "\u{85}a\u{a0}b\u{1680}c\u{2000}d\u{200a}e\u{2028}f\u{2029}g\u{202f}h\u{205f}i\u{3000}// end",
        ),
        ("zero width space is not whitespace", "a\u{200b}b"),
        ("unicode space before invalid token", "x\n\u{a0}\u{2003}~"),
        ("byte literals", r#"'0' '"' '\\' '\t' '\''"#),
        ("unterminated byte", "'a"),
        (
            "ranges and patterns",
            "@derive(Copy) 0..s.len .Some(x) => f()? ?? '?'",
        ),
        ("comment only", "// only comment"),
        ("comment tail", "x // tail\n y"),
        ("string escapes", "let s = \"hi\\n\\t\\\"\""),
        ("unicode string", "let s = \"λ☃\""),
        (
            "operators",
            "a && b || c << 2 >> 1 -> x += 1 != 2 <= 3 >= 4 /= 5",
        ),
        ("numbers and suffixes", "0x1f_u8 42i64 1_000"),
        ("punctuation", "{}[](),.:;+-*/%=<>!&|^"),
        ("slash star", "a/*b"),
        ("tabs and crlf comment", "\tfn\tmain()\t// x\r\n"),
        ("string then newline", "\"a\nb\""),
        ("snowman outside token", "fn main(){☃}"),
        ("unicode outside token", "λ"),
        ("unterminated string", "fn main(){let a=\"x}"),
        ("unterminated string at eof", "\"abc"),
        ("backslash at eof", "\"a\\"),
    ];
    for (name, source) in cases {
        compare(&binary, name, source);
    }
    eprintln!(
        "differential lexer: {} edge and malformed inputs",
        cases.len()
    );
    fs::remove_dir_all(dir).unwrap();
}
