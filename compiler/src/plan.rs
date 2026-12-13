//! Lower a checked, loop-free subset of Pi Blood to a data-only Dream graph.
use crate::syntax::{self, Cursor, Result};
use serde_json::{Value, json};
use std::collections::HashMap;

struct Graph<'a> {
    cursor: Cursor<'a>,
    bindings: HashMap<&'a str, usize>,
    nodes: usize,
}

impl<'a> Graph<'a> {
    fn literal(&mut self) -> Result<String> {
        let token = self.cursor.next()?;
        if !token.text.starts_with('"') {
            return Err(token.error("expected a string literal"));
        }
        let value = syntax::string(token)?;
        if value.len() > 4096 || value.contains('\0') {
            return Err(token.error("invalid plan literal"));
        }
        Ok(value)
    }

    fn reference(&mut self) -> Result<usize> {
        let token = self.cursor.peek();
        let name = self.cursor.ident()?;
        self.bindings
            .get(name)
            .copied()
            .ok_or_else(|| token.error("expected a prior tool result"))
    }

    fn value(&mut self, steps: &mut Vec<Value>, depth: usize) -> Result<usize> {
        let token = self.cursor.peek();
        if self
            .cursor
            .tokens
            .get(self.cursor.at + 1)
            .is_none_or(|t| t.text != "(")
        {
            return self.reference();
        }
        if depth >= 16 || self.nodes >= 32 {
            return Err(token.error("plan exceeds depth or call limit"));
        }
        self.nodes += 1;
        let name = self.cursor.ident()?;
        self.cursor.want("(")?;
        let node = match name {
            "search" => {
                let pattern = self.literal()?;
                self.cursor.want(",")?;
                let path = self.literal()?;
                if path.is_empty()
                    || path.contains(['/', '\\', ':'])
                    || matches!(path.as_str(), "." | ".." | "-")
                {
                    return Err(token.error("expected a single workspace file name"));
                }
                json!({"op":"search", "pattern":pattern, "path":path})
            }
            "matches" | "fields" => {
                let input = self.value(steps, depth + 1)?;
                self.cursor.want(",")?;
                let argument = self.literal()?;
                if name == "matches" {
                    json!({"op":"filter", "input":input, "pattern":argument})
                } else if argument == "END {print NR}" {
                    json!({"op":"count", "input":input})
                } else {
                    return Err(token.error("only line counting is supported by fields"));
                }
            }
            _ => return Err(token.error("unsupported plan operation")),
        };
        self.cursor.want(")")?;
        let id = steps.len();
        steps.push(node);
        Ok(id)
    }

    fn output(&mut self, steps: &mut Vec<Value>) -> Result<()> {
        let newline = self.cursor.eat("println");
        if !newline {
            self.cursor.want("print")?;
        }
        self.cursor.want("(")?;
        let node = if self.cursor.peek().text.starts_with('"') {
            json!({"op":"literal", "text":self.literal()?, "newline":newline})
        } else {
            let input = self.value(steps, 0)?;
            json!({"op":"output", "input":input, "newline":newline})
        };
        self.cursor.want(")")?;
        self.cursor.eat(";");
        steps.push(node);
        Ok(())
    }

    fn arm(&mut self, steps: &mut Vec<Value>) -> Result<Vec<Value>> {
        self.cursor.want("{")?;
        let start = steps.len();
        self.output(steps)?;
        self.cursor.want("}")?;
        Ok(steps.split_off(start))
    }

    fn body(mut self) -> Result<Value> {
        let mut steps = Vec::new();
        self.cursor.want("{")?;
        while self.cursor.eat("let") {
            let name = self.cursor.ident()?;
            self.cursor.want("=")?;
            let id = self.value(&mut steps, 0)?;
            self.bindings.insert(name, id);
            self.cursor.eat(";");
        }
        if self.cursor.eat("if") {
            let input = self.reference()?;
            for token in [".", "len", "(", ")", "==", "0"] {
                self.cursor.want(token)?;
            }
            let empty = self.arm(&mut steps)?;
            self.cursor.want("else")?;
            let nonempty = self.arm(&mut steps)?;
            steps.push(json!({"op":"ifEmpty", "input":input, "empty":empty, "nonempty":nonempty}));
        } else {
            self.output(&mut steps)?;
        }
        self.cursor.want("}")?;
        if !self.cursor.peek().text.is_empty() || self.nodes == 0 {
            return Err(self.cursor.peek().error("expected one search workflow"));
        }
        Ok(json!({"version":1, "steps":steps}))
    }
}

pub fn compile(source: &str) -> Result<Value> {
    if source.len() > 65536 {
        return Err("plan source exceeds 64 KiB".into());
    }
    let tokens = syntax::lex(source)?;
    let symbols = syntax::declarations(&tokens, true)?;
    let [main] = symbols.functions.as_slice() else {
        return Err("expected only fn main".into());
    };
    if main.name != "main" || !symbols.constants.is_empty() {
        return Err("expected only fn main".into());
    }
    let graph = Graph {
        cursor: Cursor {
            tokens: &tokens,
            at: main.body,
        },
        bindings: HashMap::new(),
        nodes: 0,
    }
    .body()?;
    // The restricted grammar does not replace Blood's type, scope and effect checks.
    crate::compile_pi(source)?;
    Ok(graph)
}
