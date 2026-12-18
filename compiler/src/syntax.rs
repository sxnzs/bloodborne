use crate::ir::Ty;
use std::collections::HashMap;

pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Copy)]
pub struct Token<'a> {
    pub text: &'a str,
    pub line: usize,
    pub column: usize,
    pub start: usize,
}

impl Token<'_> {
    pub fn error(self, message: impl std::fmt::Display) -> String {
        format!("{}:{}: {message}", self.line, self.column)
    }
}

pub fn lex(source: &str) -> Result<Vec<Token<'_>>> {
    let mut tokens = Vec::new();
    let mut offset = 0;
    for (i, line) in source.lines().enumerate() {
        let mut rest = line.trim_start();
        while !rest.is_empty() && !rest.starts_with("//") {
            let mut tok = Token {
                text: rest,
                line: i + 1,
                column: line.len() - rest.len() + 1,
                start: offset + line.len() - rest.len(),
            };
            let first = rest.as_bytes()[0];
            let len = if first.is_ascii_alphanumeric() || first == b'_' {
                rest.bytes()
                    .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_')
                    .count()
            } else if matches!(first, b'"' | b'\'') {
                let mut chars = rest.char_indices().skip(1);
                loop {
                    match chars.next() {
                        Some((end, ch)) if ch == char::from(first) => break end + 1,
                        Some((_, '\\')) => {
                            chars.next();
                        }
                        None => return Err(tok.error("unterminated string")),
                        _ => {}
                    }
                }
            } else if [
                "->", "==", "!=", "<=", ">=", "&&", "||", "<<", ">>", "+=", "-=", "*=", "/=", "%=",
                "&=", "|=", "^=", "..", "??", "=>",
            ]
            .iter()
            .any(|s| rest.starts_with(s))
            {
                2
            } else if b"{}[](),.:;+-*/%=<>!&|^?@".contains(&first) {
                1
            } else {
                return Err(tok.error("unexpected character"));
            };
            tok.text = &rest[..len];
            tokens.push(tok);
            rest = rest[len..].trim_start();
        }
        offset += line.len();
        let tail = &source[offset..];
        offset += if tail.starts_with("\r\n") {
            2
        } else if tail.starts_with('\n') {
            1
        } else {
            0
        };
    }
    tokens.push(Token {
        text: "",
        line: source.lines().count() + 1,
        column: 1,
        start: source.len(),
    });
    Ok(tokens)
}

pub fn string(tok: Token<'_>) -> Result<String> {
    let mut out = String::new();
    let mut chars = tok.text[1..tok.text.len() - 1].chars();
    while let Some(ch) = chars.next() {
        out.push(if ch == '\\' {
            match chars.next() {
                Some('n') => '\n',
                Some('r') => '\r',
                Some('t') => '\t',
                Some('0') => '\0',
                Some('\'') if tok.text.starts_with('\'') => '\'',
                Some(c @ ('\\' | '"')) => c,
                _ => return Err(tok.error("invalid string escape")),
            }
        } else if ch == '$' && chars.as_str().starts_with('$') {
            chars.next();
            '$'
        } else {
            ch
        });
    }
    Ok(out)
}

pub fn integer(tok: Token<'_>, negative: bool, hint: Option<Ty>) -> Result<(Ty, i128)> {
    let (digits, ty) = ["u8", "u32", "u64", "i32", "i64"]
        .iter()
        .find_map(|s| tok.text.strip_suffix(s).map(|n| (n, scalar(s).unwrap())))
        .unwrap_or_else(|| {
            (
                tok.text,
                hint.filter(|t| t.range().is_some()).unwrap_or(if negative {
                    Ty::I64
                } else {
                    Ty::U64
                }),
            )
        });
    let (digits, radix) = if let Some(s) = digits.strip_prefix("0x") {
        (s, 16)
    } else if let Some(s) = digits.strip_prefix("0b") {
        (s, 2)
    } else {
        (digits, 10)
    };
    let n = i128::from_str_radix(&digits.replace('_', ""), radix)
        .map_err(|_| tok.error("invalid integer"))?;
    let n = if negative { -n } else { n };
    let (min, max) = ty.range().unwrap();
    if n < min || n > max {
        return Err(tok.error(format!("literal out of range for {ty:?}")));
    }
    Ok((ty, n))
}

fn scalar(s: &str) -> Option<Ty> {
    Some(match s {
        "u8" => Ty::U8,
        "u32" => Ty::U32,
        "u64" => Ty::U64,
        "i32" => Ty::I32,
        "i64" => Ty::I64,
        "bool" => Ty::Bool,
        "str" => Ty::Str,
        _ => return None,
    })
}

pub struct Cursor<'a> {
    pub tokens: &'a [Token<'a>],
    pub at: usize,
}

impl<'a> Cursor<'a> {
    pub fn peek(&self) -> Token<'a> {
        self.tokens[self.at]
    }
    pub fn next(&mut self) -> Result<Token<'a>> {
        let t = self.peek();
        if t.text.is_empty() {
            return Err(t.error("unexpected end of file"));
        }
        self.at += 1;
        Ok(t)
    }
    pub fn eat(&mut self, text: &str) -> bool {
        if self.peek().text != text {
            return false;
        }
        self.at += 1;
        true
    }
    pub fn want(&mut self, text: &str) -> Result<()> {
        if self.eat(text) {
            Ok(())
        } else {
            Err(self.peek().error(format!("expected `{text}`")))
        }
    }
    pub fn ident(&mut self) -> Result<&'a str> {
        let t = self.next()?;
        let first = t.text.as_bytes()[0];
        if !(first.is_ascii_alphabetic() || first == b'_')
            || matches!(
                t.text,
                "fn" | "priv"
                    | "pub"
                    | "namespace"
                    | "for"
                    | "in"
                    | "const"
                    | "let"
                    | "mut"
                    | "return"
                    | "if"
                    | "else"
                    | "while"
                    | "loop"
                    | "break"
                    | "continue"
                    | "true"
                    | "false"
                    | "needs"
                    | "unsafe"
            )
        {
            return Err(t.error("expected identifier"));
        }
        Ok(t.text)
    }
    pub fn ty(&mut self) -> Result<Ty> {
        if self.eat("simd") {
            for s in ["<", "u8", ",", "32", ">"] {
                self.want(s)?;
            }
            return Ok(Ty::U8x32);
        }
        if self.eat("(") {
            self.want(")")?;
            return Ok(Ty::Unit);
        }
        let t = self.next()?;
        scalar(t.text).ok_or_else(|| t.error(format!("unsupported type `{}`", t.text)))
    }
}

pub struct Signature<'a> {
    pub name: &'a str,
    pub public: bool,
    pub params: Vec<(&'a str, Ty, bool)>,
    pub result: Ty,
    pub output: bool,
    pub tools: bool,
    pub body: usize,
}

#[derive(Default)]
pub struct Symbols<'a> {
    pub functions: Vec<Signature<'a>>,
    pub ids: HashMap<&'a str, usize>,
    pub text_ids: HashMap<&'a str, usize>,
    pub constants: HashMap<&'a str, (Ty, i128)>,
}

pub fn declarations<'a>(tokens: &'a [Token<'a>], pi: bool) -> Result<Symbols<'a>> {
    let mut c = Cursor { tokens, at: 0 };
    let mut symbols = Symbols::default();
    if c.eat("namespace") {
        c.ident()?;
        c.eat(";");
    }
    while !c.peek().text.is_empty() {
        let public = !c.eat("priv") && c.eat("pub");
        let constant = c.eat("const");
        if !constant {
            c.want("fn")?;
        }
        let t = c.peek();
        let name = c.ident()?;
        if matches!(name, "print" | "println" | "input" | "assert" | "std")
            || symbols.ids.contains_key(name)
            || symbols.constants.contains_key(name)
        {
            return Err(t.error(format!("reserved or duplicate name `{name}`")));
        }
        if constant {
            c.want(":")?;
            let ty = c.ty()?;
            c.want("=")?;
            let negative = c.eat("-");
            let (actual, n) = integer(c.next()?, negative, Some(ty))?;
            if actual != ty {
                return Err(t.error("integer constant type mismatch"));
            }
            symbols.constants.insert(name, (ty, n));
            c.eat(";");
            continue;
        }
        c.want("(")?;
        let mut params = Vec::new();
        while !c.eat(")") {
            let mutable = c.eat("mut");
            let arg = c.ident()?;
            if params.len() >= 64 {
                return Err(t.error("too many parameters"));
            }
            if params.iter().any(|(n, _, _)| *n == arg) {
                return Err(t.error("duplicate parameter"));
            }
            c.want(":")?;
            params.push((arg, c.ty()?, mutable));
            if !c.eat(",") {
                c.want(")")?;
                break;
            }
        }
        let result = if c.eat("->") { c.ty()? } else { Ty::Unit };
        let mut output = false;
        let mut tools = false;
        if c.eat("needs") {
            c.want("{")?;
            while !c.eat("}") {
                let effect = c.next()?;
                match effect.text {
                    "Output" if !output => output = true,
                    "Tools" if pi && !tools => tools = true,
                    _ if pi => return Err(effect.error("expected Output or Tools, once each")),
                    _ => return Err(effect.error("only `Output` is supported, once")),
                }
                if !c.eat(",") {
                    c.want("}")?;
                    break;
                }
            }
        }
        let body = c.at;
        c.want("{")?;
        let mut depth = 1;
        while depth > 0 {
            match c.next()?.text {
                "{" => depth += 1,
                "}" => depth -= 1,
                _ => {}
            }
        }
        symbols.ids.insert(name, symbols.functions.len());
        symbols.functions.push(Signature {
            name,
            public,
            params,
            result,
            output,
            tools,
            body,
        });
    }
    Ok(symbols)
}
