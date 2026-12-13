mod compiler;
pub mod ir;
pub mod plan;
pub mod quickjs;
mod syntax;

pub use compiler::compile;

pub fn compile_pi(source: &str) -> Result<ir::Program, String> {
    let linked = format!("{source}\n{}", include_str!("../pi/tools.blood"));
    compiler::lower(&linked, true)
}

// Reference span output for the trusted Blood scanner in bootstrap/lexer.blood.
#[doc(hidden)]
pub fn lex_reference_lines(source: &str) -> Result<Vec<String>, String> {
    syntax::lex(source).map(|tokens| {
        tokens
            .iter()
            .map(|t| {
                format!(
                    "{}:{}:{}:{}:{}",
                    t.start,
                    t.start + t.text.len(),
                    t.line,
                    t.column,
                    t.text
                )
            })
            .collect()
    })
}
