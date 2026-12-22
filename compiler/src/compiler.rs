use crate::ir::{Bin, Builtin, Function, Op, Program, Ty};
use crate::syntax::{self, Cursor, Result, Signature, Symbols, Token};
use std::collections::HashMap;

fn text_method(name: &str) -> bool {
    matches!(name, "starts_with" | "ends_with" | "contains" | "split")
}

pub fn compile(source: &str) -> Result<Program> {
    lower(source, false)
}

pub(crate) fn lower(source: &str, pi: bool) -> Result<Program> {
    let mut tokens = syntax::lex(source)?;
    let end = tokens.len();
    if tokens.windows(3).any(|w| {
        w[1].text == "." && ((w[0].text == "std" && w[2].text == "text") || text_method(w[2].text))
    }) {
        tokens.extend(syntax::lex(include_str!("../std/text.blood"))?);
    }
    // Keep the user's EOF and namespace separate from the trusted library.
    let mut symbols = syntax::declarations(&tokens[..end], pi)?;
    if end < tokens.len() {
        for mut sig in syntax::declarations(&tokens[end..], false)?.functions {
            sig.body += end;
            symbols.text_ids.insert(sig.name, symbols.functions.len());
            symbols.functions.push(sig);
        }
    }
    let main = *symbols.ids.get("main").ok_or("1:1: missing fn main()")?;
    if !symbols.functions[main].params.is_empty() {
        return Err(tokens[symbols.functions[main].body].error("main takes no arguments"));
    }
    let functions = symbols
        .functions
        .iter()
        .map(|sig| {
            let params = sig.params.len();
            let mut compiler = Compiler {
                c: Cursor {
                    tokens: &tokens,
                    at: sig.body,
                },
                symbols: &symbols,
                library: sig.body >= end,
                sig,
                function: Function {
                    name: if sig.body >= end {
                        format!("std.text.{}", sig.name)
                    } else {
                        sig.name.into()
                    },
                    params,
                    locals: 0,
                    local_types: vec![],
                    result: sig.result,
                    code: vec![],
                },
                scopes: vec![HashMap::new()],
                loops: vec![],
            };
            for &(name, ty, mutable) in &sig.params {
                compiler.declare(name, ty, mutable)?;
            }
            if let Some(ty) = compiler.block(Some(sig.result), 0)? {
                let end = compiler.previous();
                expect(end, sig.result, ty)?;
                compiler.emit(end, Op::Ret);
            }
            Ok(compiler.function)
        })
        .collect::<Result<_>>()?;
    let program = Program { functions, main };
    for f in &program.functions {
        verify_stack(&program, f)?;
    }
    Ok(program)
}

// Branches must agree on stack height even when a break jumps out of a nested expression.
fn verify_stack(program: &Program, f: &Function) -> Result<()> {
    let mut seen = vec![None; f.code.len()];
    let mut work = vec![(0, 0_usize)];
    while let Some((pc, height)) = work.pop() {
        let Some((line, op)) = f.code.get(pc) else {
            return Err(format!("invalid jump in {}", f.name));
        };
        if let Some(previous) = seen[pc] {
            if previous != height {
                return Err(format!("{line}:1: cannot jump out of a partial expression"));
            }
            continue;
        }
        seen[pc] = Some(height);
        let (pop, push) = match op {
            Op::Num(_) | Op::Load(_) | Op::Str(_) | Op::Builtin(Builtin::Input) => (0, 1),
            Op::Drop | Op::Store(_) => (1, 0),
            Op::Binary(..) | Op::Builtin(Builtin::Index | Builtin::Load32 | Builtin::Split) => {
                (2, 1)
            }
            Op::Builtin(Builtin::UnpackSplit) => (1, 2),
            Op::Builtin(Builtin::Slice) => (3, 1),
            Op::Builtin(_) => (1, 1),
            Op::Call(id) => (program.functions[*id].params, 1),
            Op::Tool { argc, .. } => (*argc, 1),
            Op::Jump(target) => {
                work.push((*target, height));
                continue;
            }
            Op::JumpFalse(_) => (1, 0),
            Op::Ret if height != 1 => {
                return Err(format!("{line}:1: unbalanced expression at return"));
            }
            Op::Ret => continue,
        };
        let next = height
            .checked_sub(pop)
            .ok_or_else(|| format!("{line}:1: incomplete expression"))?
            + push;
        if let Op::JumpFalse(target) = op {
            work.push((*target, next));
        }
        work.push((pc + 1, next));
    }
    Ok(())
}

#[derive(Clone, Copy)]
struct Local {
    slot: usize,
    ty: Ty,
    mutable: bool,
}
struct Loop {
    start: usize,
    exits: Vec<usize>,
}
struct Compiler<'a> {
    c: Cursor<'a>,
    symbols: &'a Symbols<'a>,
    library: bool,
    sig: &'a Signature<'a>,
    function: Function,
    scopes: Vec<HashMap<&'a str, Local>>,
    loops: Vec<Loop>,
}

fn expect(t: Token<'_>, wanted: Ty, got: Ty) -> Result<()> {
    if wanted == got {
        Ok(())
    } else {
        Err(t.error(format!("expected {wanted:?}, found {got:?}")))
    }
}

fn depth(t: Token<'_>, level: usize) -> Result<()> {
    if level > 48 {
        Err(t.error("nesting limit exceeded"))
    } else {
        Ok(())
    }
}

fn operator(s: &str) -> Option<(u8, Bin)> {
    use Bin::*;
    Some(match s {
        "||" => (1, Or),
        "&&" => (2, And),
        "==" => (3, Eq),
        "!=" => (3, Ne),
        "<" => (3, Lt),
        "<=" => (3, Le),
        ">" => (3, Gt),
        ">=" => (3, Ge),
        "|" => (4, Or),
        "^" => (5, Xor),
        "&" => (6, And),
        "<<" => (7, Shl),
        ">>" => (7, Shr),
        "+" => (8, Add),
        "-" => (8, Sub),
        "*" => (9, Mul),
        "/" => (9, Div),
        "%" => (9, Rem),
        _ => return None,
    })
}

impl<'a> Compiler<'a> {
    fn previous(&self) -> Token<'a> {
        self.c.tokens[self.c.at - 1]
    }
    fn pc(&self) -> usize {
        self.function.code.len()
    }
    fn emit(&mut self, t: Token<'_>, op: Op) -> usize {
        self.function.code.push((t.line, op));
        self.pc() - 1
    }
    fn patch(&mut self, at: usize) {
        let dest = self.pc();
        match &mut self.function.code[at].1 {
            Op::Jump(j) | Op::JumpFalse(j) => *j = dest,
            _ => unreachable!(),
        }
    }
    fn declare(&mut self, name: &'a str, ty: Ty, mutable: bool) -> Result<usize> {
        let slot = self.slot(ty)?;
        let scope = self.scopes.last_mut().unwrap();
        if scope.insert(name, Local { slot, ty, mutable }).is_some() {
            return Err(self.previous().error(format!("duplicate local `{name}`")));
        }
        Ok(slot)
    }
    fn slot(&mut self, ty: Ty) -> Result<usize> {
        let slot = self.function.locals;
        if slot >= 256 {
            return Err(self.previous().error("local variable limit exceeded"));
        }
        self.function.locals += 1;
        self.function.local_types.push(ty);
        Ok(slot)
    }
    fn local(&self, t: Token<'_>) -> Result<Local> {
        self.scopes
            .iter()
            .rev()
            .find_map(|s| s.get(t.text).copied())
            .ok_or_else(|| t.error(format!("unknown variable `{}`", t.text)))
    }
    fn typed(&mut self, ty: Ty, d: usize) -> Result<()> {
        let t = self.c.peek();
        let actual = self.expr(0, Some(ty), d + 1)?;
        expect(t, ty, actual)
    }
    // A falling-through block leaves one value on the stack. None denotes a terminating edge.
    fn block(&mut self, hint: Option<Ty>, d: usize) -> Result<Option<Ty>> {
        depth(self.c.peek(), d)?;
        self.c.want("{")?;
        self.scopes.push(HashMap::new());
        let mut result = Some(Ty::Unit);
        let mut tail = false;
        while self.c.peek().text != "}" {
            let t = self.c.peek();
            let mut value = None;
            if self.c.eat("let") {
                let mutable = self.c.eat("mut");
                let name = self.c.ident()?;
                let declared = if self.c.eat(":") {
                    Some(self.c.ty()?)
                } else {
                    None
                };
                self.c.want("=")?;
                let ty = self.expr(0, declared, d + 1)?;
                if let Some(expected) = declared {
                    expect(t, expected, ty)?;
                }
                let slot = self.declare(name, ty, mutable)?;
                self.emit(t, Op::Store(slot));
            } else if self.c.eat("return") {
                if self.sig.result == Ty::Unit && matches!(self.c.peek().text, "}" | ";") {
                    self.emit(t, Op::Num(0));
                } else {
                    self.typed(self.sig.result, d)?;
                }
                self.emit(t, Op::Ret);
                result = None;
            } else if self.c.eat("while") || self.c.eat("loop") || self.c.eat("for") {
                let frame = self.loop_header(t, d)?;
                let start = frame.start;
                self.loops.push(frame);
                if self.block(None, d + 1)?.is_some() {
                    self.emit(t, Op::Drop);
                    self.emit(t, Op::Jump(start));
                }
                let frame = self.loops.pop().unwrap();
                if t.text == "for" {
                    self.scopes.pop();
                }
                if frame.exits.is_empty() {
                    result = None;
                }
                for at in frame.exits {
                    self.patch(at);
                }
            } else if self.c.eat("break") || self.c.eat("continue") {
                let start = self
                    .loops
                    .last()
                    .ok_or_else(|| t.error("not inside loop"))?
                    .start;
                let at = self.emit(t, Op::Jump(start));
                if t.text == "break" {
                    self.loops.last_mut().unwrap().exits.push(at);
                }
                result = None;
            } else if self.c.eat("if") {
                value = self.branch(t, hint, d + 1)?;
                if value.is_none() {
                    result = None;
                }
            } else if self.c.tokens.get(self.c.at + 1).is_some_and(|x| {
                matches!(
                    x.text,
                    "=" | "+=" | "-=" | "*=" | "/=" | "%=" | "&=" | "|=" | "^="
                )
            }) {
                self.c.next()?;
                let var = self.local(t)?;
                if !var.mutable {
                    return Err(t.error(format!("`{}` is immutable", t.text)));
                }
                let op = self.c.next()?;
                let compound = operator(op.text.trim_end_matches('='));
                if compound.is_some() {
                    self.emit(t, Op::Load(var.slot));
                }
                self.typed(var.ty, d)?;
                if let Some((_, bin)) = compound {
                    self.binary(op, bin, var.ty, var.ty)?;
                }
                self.emit(t, Op::Store(var.slot));
            } else {
                value = Some(self.expr(0, hint, d + 1)?);
            }
            let last = self.previous();
            let semi = self.c.eat(";");
            let end = self.c.peek().text == "}";
            if result.is_none() && !end {
                return Err(self.c.peek().error("unreachable statement"));
            }
            if !semi && !end && last.text != "}" && self.c.peek().line == last.line {
                return Err(self.c.peek().error("expected newline or `;`"));
            }
            if let Some(ty) = value {
                if end && !semi {
                    result = Some(ty);
                    tail = true;
                    break;
                }
                self.emit(t, Op::Drop);
            }
        }
        let end = self.c.next()?;
        self.scopes.pop();
        if result.is_some() && !tail {
            self.emit(end, Op::Num(0));
        }
        Ok(result)
    }
    fn loop_header(&mut self, t: Token<'a>, d: usize) -> Result<Loop> {
        let mut start = self.pc();
        if t.text == "loop" {
            return Ok(Loop {
                start,
                exits: vec![],
            });
        }
        if t.text == "while" {
            self.typed(Ty::Bool, d)?;
        } else {
            let name = self.c.ident()?;
            let annotation = if self.c.eat(":") {
                Some(self.c.ty()?)
            } else {
                None
            };
            self.c.want("in")?;
            let iterable = self.expr(0, Some(Ty::U64), d + 1)?;
            if iterable == Ty::Split {
                if let Some(ty) = annotation {
                    expect(t, Ty::Str, ty)?;
                }
                return self.split_loop(t, name);
            }
            expect(t, Ty::U64, iterable)?;
            if let Some(ty) = annotation {
                expect(t, Ty::U64, ty)?;
            }
            self.c.want("..")?;
            self.typed(Ty::U64, d)?;
            // Both bounds see the enclosing scope.
            self.scopes.push(HashMap::new());
            let index = self.declare(name, Ty::U64, false)?;
            let limit = self.slot(Ty::U64)?;
            self.emit(t, Op::Store(limit));
            self.emit(t, Op::Store(index));
            // The first iteration skips the increment; continue lands on it.
            let first = self.emit(t, Op::Jump(0));
            start = self.pc();
            self.emit(t, Op::Load(index));
            self.emit(t, Op::Num(1));
            self.emit(t, Op::Binary(Bin::Add, Ty::U64));
            self.emit(t, Op::Store(index));
            self.patch(first);
            self.emit(t, Op::Load(index));
            self.emit(t, Op::Load(limit));
            self.emit(t, Op::Binary(Bin::Lt, Ty::U64));
        }
        Ok(Loop {
            start,
            exits: vec![self.emit(t, Op::JumpFalse(0))],
        })
    }
    fn split_loop(&mut self, t: Token<'a>, name: &'a str) -> Result<Loop> {
        self.scopes.push(HashMap::new());
        let part = self.declare(name, Ty::Str, false)?;
        let text = self.slot(Ty::Str)?;
        let sep = self.slot(Ty::Str)?;
        let from = self.slot(Ty::U64)?;
        let end = self.slot(Ty::U64)?;
        self.emit(t, Op::Builtin(Builtin::UnpackSplit));
        self.emit(t, Op::Store(sep));
        self.emit(t, Op::Store(text));
        self.emit(t, Op::Num(0));
        self.emit(t, Op::Store(from));
        // from == len yields the final empty field. Advance before the body
        // so a continue cannot repeat the same field.
        let start = self.pc();
        self.emit(t, Op::Load(from));
        self.emit(t, Op::Load(text));
        self.emit(t, Op::Builtin(Builtin::Len));
        self.emit(t, Op::Binary(Bin::Le, Ty::U64));
        let exit = self.emit(t, Op::JumpFalse(0));
        self.emit(t, Op::Load(text));
        self.emit(t, Op::Load(sep));
        self.emit(t, Op::Load(from));
        self.emit(t, Op::Call(self.symbols.text_ids["find_from"]));
        self.emit(t, Op::Store(end));
        self.emit(t, Op::Load(text));
        self.emit(t, Op::Load(from));
        self.emit(t, Op::Load(end));
        self.emit(t, Op::Builtin(Builtin::Slice));
        self.emit(t, Op::Store(part));
        self.emit(t, Op::Load(end));
        self.emit(t, Op::Load(sep));
        self.emit(t, Op::Builtin(Builtin::Len));
        self.emit(t, Op::Binary(Bin::Add, Ty::U64));
        self.emit(t, Op::Store(from));
        Ok(Loop {
            start,
            exits: vec![exit],
        })
    }
    fn branch(&mut self, t: Token<'a>, hint: Option<Ty>, d: usize) -> Result<Option<Ty>> {
        depth(t, d)?;
        self.typed(Ty::Bool, d)?;
        let otherwise = self.emit(t, Op::JumpFalse(0));
        let yes = self.block(hint, d + 1)?;
        let skip = yes.map(|_| self.emit(t, Op::Jump(0)));
        self.patch(otherwise);
        let no = if self.c.eat("else") {
            if self.c.eat("if") {
                self.branch(self.previous(), hint, d + 1)?
            } else {
                self.block(hint, d + 1)?
            }
        } else {
            self.emit(t, Op::Num(0));
            Some(Ty::Unit)
        };
        if let Some(at) = skip {
            self.patch(at);
        }
        if let (Some(a), Some(b)) = (yes, no) {
            expect(t, a, b)?;
        }
        Ok(yes.or(no))
    }
    fn expr(&mut self, min: u8, hint: Option<Ty>, d: usize) -> Result<Ty> {
        depth(self.c.peek(), d)?;
        let mut ty = self.atom(hint, d)?;
        loop {
            let t = self.c.peek();
            if self.c.eat("[") {
                if ty == Ty::Split {
                    self.emit(t, Op::Builtin(Builtin::UnpackSplit));
                    self.typed(Ty::U64, d)?;
                    self.c.want("]")?;
                    self.emit(t, Op::Call(self.symbols.text_ids["part_at"]));
                    ty = Ty::Str;
                    continue;
                }
                expect(t, Ty::Str, ty)?;
                self.typed(Ty::U64, d)?;
                if self.c.eat("..") {
                    self.typed(Ty::U64, d)?;
                    self.emit(t, Op::Builtin(Builtin::Slice));
                } else {
                    self.emit(t, Op::Builtin(Builtin::Index));
                    ty = Ty::U8;
                }
                self.c.want("]")?;
                continue;
            }
            if self.c.eat(".") {
                let name = self.c.next()?;
                if ty == Ty::Split && name.text == "len" {
                    if self.c.eat("(") {
                        self.c.want(")")?;
                    }
                    self.emit(name, Op::Builtin(Builtin::UnpackSplit));
                    self.emit(name, Op::Call(self.symbols.text_ids["part_count"]));
                    ty = Ty::U64;
                    continue;
                }
                if ty == Ty::Str && name.text == "len" && self.c.peek().text != "(" {
                    self.emit(name, Op::Builtin(Builtin::Len));
                    ty = Ty::U64;
                    continue;
                }
                self.c.want("(")?;
                if ty == Ty::Str && text_method(name.text) {
                    ty = self.text_method_call(name, d)?;
                    continue;
                }
                let (builtin, result) = match (ty, name.text) {
                    (Ty::Str, "clone") => {
                        // Local strings borrow immutable storage for the entire run.
                        self.c.want(")")?;
                        continue;
                    }
                    (Ty::Str, "byte") => {
                        self.typed(Ty::U64, d)?;
                        (Builtin::Index, Ty::U8)
                    }
                    (Ty::Str, "slice") => {
                        self.typed(Ty::U64, d)?;
                        self.c.want(",")?;
                        self.typed(Ty::U64, d)?;
                        (Builtin::Slice, Ty::Str)
                    }
                    (Ty::Str, "len") => (Builtin::Len, Ty::U64),
                    (Ty::Mask, "bitmask") => (Builtin::Bitmask, Ty::U32),
                    (_, "trailing_zeros") if ty.range().is_some() => (Builtin::Zeros(ty), Ty::U64),
                    (_, "count_ones") if ty.range().is_some() => (Builtin::Ones(ty), Ty::U64),
                    (_, s) if ty.range().is_some() && s.starts_with("to_") => {
                        let target = match s {
                            "to_u64" => Ty::U64,
                            "to_u32" => Ty::U32,
                            "to_u8" => Ty::U8,
                            "to_i64" => Ty::I64,
                            "to_i32" => Ty::I32,
                            _ => return Err(name.error("unknown conversion")),
                        };
                        (Builtin::Cast(target), target)
                    }
                    _ => return Err(name.error(format!("unsupported method on {ty:?}"))),
                };
                self.c.want(")")?;
                self.emit(name, Op::Builtin(builtin));
                ty = result;
                continue;
            }
            let Some((prec, bin)) = operator(t.text) else {
                break;
            };
            if prec < min {
                break;
            }
            self.c.next()?;
            if matches!(t.text, "&&" | "||") {
                expect(t, Ty::Bool, ty)?;
                let branch = self.emit(t, Op::JumpFalse(0));
                if t.text == "&&" {
                    let right = self.expr(prec + 1, Some(Ty::Bool), d + 1)?;
                    expect(t, Ty::Bool, right)?;
                } else {
                    self.emit(t, Op::Num(1));
                }
                let skip = self.emit(t, Op::Jump(0));
                self.patch(branch);
                if t.text == "||" {
                    let right = self.expr(prec + 1, Some(Ty::Bool), d + 1)?;
                    expect(t, Ty::Bool, right)?;
                } else {
                    self.emit(t, Op::Num(0));
                }
                self.patch(skip);
            } else {
                let right = self.expr(prec + 1, Some(ty), d + 1)?;
                ty = self.binary(t, bin, ty, right)?;
            }
        }
        Ok(ty)
    }
    fn binary(&mut self, t: Token<'_>, bin: Bin, left: Ty, right: Ty) -> Result<Ty> {
        expect(t, left, right)?;
        let ty = match (bin, left) {
            (Bin::Eq, Ty::U8x32) => Ty::Mask,
            (Bin::And | Bin::Or, Ty::Mask) => Ty::Mask,
            (Bin::Eq | Bin::Ne, Ty::Bool | Ty::Str) => Ty::Bool,
            (_, ty) if ty.range().is_none() => {
                return Err(t.error(format!("invalid operator for {ty:?}")));
            }
            (Bin::Eq | Bin::Ne | Bin::Lt | Bin::Le | Bin::Gt | Bin::Ge, _) => Ty::Bool,
            _ => left,
        };
        self.emit(t, Op::Binary(bin, left));
        Ok(ty)
    }
    fn atom(&mut self, hint: Option<Ty>, d: usize) -> Result<Ty> {
        let t = self.c.next()?;
        match t.text {
            "(" => {
                if self.c.eat(")") {
                    self.emit(t, Op::Num(0));
                    return Ok(Ty::Unit);
                }
                let ty = self.expr(0, hint, d + 1)?;
                self.c.want(")")?;
                Ok(ty)
            }
            "if" => self
                .branch(t, hint, d + 1)?
                .ok_or_else(|| t.error("expected a value")),
            "true" | "false" => {
                self.emit(t, Op::Num(i128::from(t.text == "true")));
                Ok(Ty::Bool)
            }
            "!" => {
                let ty = self.expr(10, Some(Ty::Bool), d + 1)?;
                expect(t, Ty::Bool, ty)?;
                self.emit(t, Op::Num(0));
                self.emit(t, Op::Binary(Bin::Eq, Ty::Bool));
                Ok(Ty::Bool)
            }
            "-" if !self.c.peek().text.starts_with(|c: char| c.is_ascii_digit()) => {
                self.emit(t, Op::Num(0));
                let ty = self.expr(10, hint, d + 1)?;
                if !matches!(ty, Ty::I32 | Ty::I64) {
                    return Err(t.error("expected signed integer"));
                }
                self.emit(t, Op::Binary(Bin::Sub, ty));
                Ok(ty)
            }
            s if s == "-" || s.as_bytes()[0].is_ascii_digit() => {
                let token = if s == "-" { self.c.next()? } else { t };
                let (ty, n) = syntax::integer(token, s == "-", hint)?;
                self.emit(t, Op::Num(n));
                Ok(ty)
            }
            s if s.starts_with('"') => {
                self.emit(t, Op::Str(syntax::string(t)?));
                Ok(Ty::Str)
            }
            s if s.starts_with('\'') => {
                let value = syntax::string(t)?;
                let [byte] = value.as_bytes() else {
                    return Err(t.error("expected a single byte"));
                };
                self.emit(t, Op::Num(i128::from(*byte)));
                Ok(Ty::U8)
            }
            "pi" if self.c.peek().text == "." => self.tool(t, d),
            "std" => {
                self.c.want(".")?;
                if self.c.eat("text") {
                    self.c.want(".")?;
                    let name = self.c.next()?;
                    if name.text == "split" {
                        self.c.want("(")?;
                        self.typed(Ty::Str, d)?;
                        self.c.want(",")?;
                        return self.text_method_call(name, d);
                    }
                    let id = *self
                        .symbols
                        .text_ids
                        .get(name.text)
                        .filter(|&&id| self.symbols.functions[id].public)
                        .ok_or_else(|| name.error("unknown std.text function"))?;
                    self.c.want("(")?;
                    return self.invoke(name, id, d);
                }
                for s in ["simd", ".", "u8x32", "."] {
                    self.c.want(s)?;
                }
                let name = self.c.next()?;
                self.c.want("(")?;
                let op = match name.text {
                    "splat" => {
                        self.typed(Ty::U8, d)?;
                        Builtin::Splat
                    }
                    "load" => {
                        self.typed(Ty::Str, d)?;
                        self.c.want(",")?;
                        self.typed(Ty::U64, d)?;
                        Builtin::Load32
                    }
                    _ => return Err(name.error("unknown SIMD operation")),
                };
                self.c.want(")")?;
                self.emit(t, Op::Builtin(op));
                Ok(Ty::U8x32)
            }
            _ if self.c.eat("(") => self.call(t, d),
            name => {
                if let Ok(var) = self.local(t) {
                    self.emit(t, Op::Load(var.slot));
                    Ok(var.ty)
                } else if let Some(&(ty, n)) = self.symbols.constants.get(name) {
                    self.emit(t, Op::Num(n));
                    Ok(ty)
                } else {
                    Err(t.error(format!("unknown variable `{name}`")))
                }
            }
        }
    }
    fn text_method_call(&mut self, name: Token<'_>, d: usize) -> Result<Ty> {
        self.typed(Ty::Str, d)?;
        self.c.eat(",");
        self.c.want(")")?;
        if name.text == "split" {
            self.emit(name, Op::Builtin(Builtin::Split));
            Ok(Ty::Split)
        } else {
            self.emit(name, Op::Call(self.symbols.text_ids[name.text]));
            Ok(Ty::Bool)
        }
    }
    fn tool(&mut self, t: Token<'_>, d: usize) -> Result<Ty> {
        if !self.sig.tools {
            return Err(t.error("call requires needs { Tools } in Pi Code Mode"));
        }
        self.c.want(".")?;
        let method = self.c.next()?;
        let piped = method.text.starts_with("pipe_");
        let requested = method.text.strip_prefix("pipe_").unwrap_or(method.text);
        let name = ["bgrep", "bfd", "bdu", "bjq", "bawk", "read"]
            .into_iter()
            .find(|&s| s == requested)
            .ok_or_else(|| method.error("unknown Pi Blood tool"))?;
        if piped && matches!(name, "bfd" | "bdu" | "read") {
            return Err(method.error("this tool expects a filesystem path, not piped input"));
        }
        self.c.want("(")?;
        let mut argc = 0;
        while !self.c.eat(")") {
            if argc >= 64 {
                return Err(t.error("too many tool arguments"));
            }
            self.typed(Ty::Str, d)?;
            argc += 1;
            if !self.c.eat(",") {
                self.c.want(")")?;
                break;
            }
        }
        if argc == 0 && piped {
            return Err(method.error("expected text to pipe"));
        }
        self.emit(t, Op::Tool { name, piped, argc });
        Ok(Ty::Str)
    }

    fn call(&mut self, t: Token<'_>, d: usize) -> Result<Ty> {
        let (op, result, output) = match t.text {
            "input" => (Op::Builtin(Builtin::Input), Ty::Str, false),
            "print" | "println" => {
                let ty = self.expr(0, None, d + 1)?;
                if ty.range().is_none() && !matches!(ty, Ty::Bool | Ty::Str) {
                    return Err(t.error("expected printable scalar"));
                }
                let op = if t.text == "print" {
                    Builtin::Print(ty)
                } else {
                    Builtin::Println(ty)
                };
                (Op::Builtin(op), Ty::Unit, true)
            }
            "assert" => {
                self.typed(Ty::Bool, d)?;
                (Op::Builtin(Builtin::Assert), Ty::Unit, false)
            }
            name => {
                let ids = if self.library {
                    &self.symbols.text_ids
                } else {
                    &self.symbols.ids
                };
                let id = *ids
                    .get(name)
                    .ok_or_else(|| t.error(format!("unknown function `{name}`")))?;
                return self.invoke(t, id, d);
            }
        };
        self.c.want(")")?;
        if output && !self.sig.output {
            return Err(t.error("call requires needs { Output }"));
        }
        self.emit(t, op);
        Ok(result)
    }
    fn invoke(&mut self, t: Token<'_>, id: usize, d: usize) -> Result<Ty> {
        let sig = &self.symbols.functions[id];
        if sig.tools && !self.sig.tools {
            return Err(t.error("call requires needs { Tools }"));
        }
        if sig.output && !self.sig.output {
            return Err(t.error("call requires needs { Output }"));
        }
        for (i, (_, ty, _)) in sig.params.iter().enumerate() {
            if i > 0 {
                self.c.want(",")?;
            }
            self.typed(*ty, d)?;
        }
        if !sig.params.is_empty() {
            self.c.eat(",");
        }
        self.c.want(")")?;
        self.emit(t, Op::Call(id));
        Ok(sig.result)
    }
}
