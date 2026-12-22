pub(crate) mod machine;

use crate::ir::{Bin, Builtin, Function, Op, Program, Ty};
use machine::{Machine, Value, binary};
use std::collections::BTreeSet;
use std::fmt::Write;

fn execute<'a>(
    p: &'a Program,
    m: &mut Machine<'a>,
    id: usize,
    mut locals: Vec<Value<'a>>,
    depth: usize,
    host: Option<&'a crate::pi_host::Host>,
) -> Result<Value<'a>, &'static str> {
    if depth >= 64 {
        return Err("host_depth_limit");
    }
    let f = &p.functions[id];
    locals.resize(f.locals, Value::Num(0));
    let mut stack = Vec::new();
    let mut pc = 0;
    loop {
        let (line, op) = &f.code[pc];
        m.tick(&f.name, *line)?;
        pc += 1;
        match *op {
            Op::Num(n) => stack.push(Value::Num(n)),
            Op::Str(ref text) => stack.push(Value::Text(text)),
            Op::Load(i) => stack.push(locals[i]),
            Op::Store(i) => locals[i] = stack.pop().unwrap(),
            Op::Drop => {
                stack.pop();
            }
            Op::Jump(to) => pc = to,
            Op::JumpFalse(to) => {
                if stack.pop().unwrap().number()? == 0 {
                    pc = to
                }
            }
            Op::Call(to) => {
                let args = stack.split_off(stack.len() - p.functions[to].params);
                stack.push(execute(p, m, to, args, depth + 1, host)?);
            }
            Op::Tool { name, argc, piped } => {
                let args = stack.split_off(stack.len() - argc);
                let text = host.ok_or("requires_pi_host")?.call(name, piped, &args)?;
                stack.push(Value::Text(text));
            }
            Op::Builtin(b) => m.builtin(&mut stack, b)?,
            Op::Binary(bin, ty) => binary(&mut stack, bin, ty)?,
            Op::Ret => return Ok(stack.pop().unwrap()),
        }
    }
}

pub fn run(p: &Program, input: &str) -> Result<String, String> {
    run_with_host(p, input, None)
}

pub fn run_with_host(
    p: &Program,
    input: &str,
    host: Option<&crate::pi_host::Host>,
) -> Result<String, String> {
    let mut m = Machine {
        input,
        output: String::new(),
        steps: 1_000_000,
        at: ("main", 0),
    };
    execute(p, &mut m, p.main, vec![], 0, host)
        .map_err(|e| format!("blood trap: {e} in {} at line {}", m.at.0, m.at.1))?;
    Ok(m.output)
}

#[derive(Clone, Copy)]
enum SlotTy {
    Known(Ty),
    Lit(usize),
}

struct LitTypes {
    parent: Vec<usize>,
    resolved: Vec<Option<Ty>>,
}

impl LitTypes {
    fn new(len: usize) -> Self {
        Self {
            parent: (0..len).collect(),
            resolved: vec![None; len],
        }
    }
    fn find(&mut self, mut x: usize) -> usize {
        while self.parent[x] != x {
            self.parent[x] = self.parent[self.parent[x]];
            x = self.parent[x];
        }
        x
    }
    fn constrain(&mut self, slot: SlotTy, ty: Ty) {
        if let SlotTy::Lit(id) = slot {
            let root = self.find(id);
            self.resolved[root] = Some(ty);
        }
    }
    fn unify(&mut self, a: SlotTy, b: SlotTy) -> SlotTy {
        match (a, b) {
            (SlotTy::Known(t), SlotTy::Known(_)) => SlotTy::Known(t),
            (SlotTy::Known(t), SlotTy::Lit(id)) | (SlotTy::Lit(id), SlotTy::Known(t)) => {
                let root = self.find(id);
                self.resolved[root] = Some(t);
                SlotTy::Known(t)
            }
            (SlotTy::Lit(x), SlotTy::Lit(y)) => {
                let rx = self.find(x);
                let ry = self.find(y);
                if rx != ry {
                    let merged = self.resolved[rx].or(self.resolved[ry]);
                    self.parent[ry] = rx;
                    self.resolved[rx] = merged;
                }
                SlotTy::Lit(rx)
            }
        }
    }
    fn resolve(&mut self, slot: SlotTy) -> Option<Ty> {
        match slot {
            SlotTy::Known(t) => Some(t),
            SlotTy::Lit(id) => {
                let root = self.find(id);
                self.resolved[root]
            }
        }
    }
}

type StackTypes = Vec<Option<Ty>>;

fn infer_types(p: &Program, f: &Function) -> (Vec<Option<StackTypes>>, StackTypes) {
    let mut lits = LitTypes::new(f.code.len());
    let mut entry: Vec<Option<Vec<SlotTy>>> = vec![None; f.code.len()];
    let mut work = Vec::new();
    if !f.code.is_empty() {
        entry[0] = Some(vec![]);
        work.push(0usize);
    }
    while let Some(start) = work.pop() {
        let mut stack = entry[start].clone().unwrap();
        let mut pc = start;
        loop {
            let (_, op) = &f.code[pc];
            let push_edge = |target: usize,
                             st: &[SlotTy],
                             entry: &mut [Option<Vec<SlotTy>>],
                             work: &mut Vec<usize>,
                             lits: &mut LitTypes| {
                if let Some(existing) = &mut entry[target] {
                    for (e, s) in existing.iter_mut().zip(st.iter()) {
                        *e = lits.unify(*e, *s);
                    }
                } else {
                    entry[target] = Some(st.to_vec());
                    work.push(target);
                }
            };
            match op {
                Op::Num(_) => stack.push(SlotTy::Lit(pc)),
                Op::Str(_) | Op::Builtin(Builtin::Input) => stack.push(SlotTy::Known(Ty::Str)),
                Op::Load(i) => stack.push(SlotTy::Known(f.local_types[*i])),
                Op::Store(i) => {
                    let v = stack.pop().unwrap();
                    lits.constrain(v, f.local_types[*i]);
                }
                Op::Drop => {
                    stack.pop();
                }
                Op::Jump(to) => {
                    push_edge(*to, &stack, &mut entry, &mut work, &mut lits);
                    break;
                }
                Op::JumpFalse(to) => {
                    let cond = stack.pop().unwrap();
                    lits.constrain(cond, Ty::Bool);
                    push_edge(*to, &stack, &mut entry, &mut work, &mut lits);
                    push_edge(pc + 1, &stack, &mut entry, &mut work, &mut lits);
                    break;
                }
                Op::Ret => {
                    let v = stack.pop().unwrap();
                    lits.constrain(v, f.result);
                    break;
                }
                Op::Call(id) => {
                    let callee = &p.functions[*id];
                    let base = stack.len() - callee.params;
                    for (k, &slot) in stack[base..].iter().enumerate() {
                        lits.constrain(slot, callee.local_types[k]);
                    }
                    stack.truncate(base);
                    stack.push(SlotTy::Known(callee.result));
                }
                Op::Tool { .. } => unreachable!("native compilation excludes Pi effects"),
                Op::Builtin(b) => match *b {
                    Builtin::Input => unreachable!(),
                    Builtin::Print(ty) | Builtin::Println(ty) => {
                        let v = stack.pop().unwrap();
                        lits.constrain(v, ty);
                        stack.push(SlotTy::Known(Ty::Unit));
                    }
                    Builtin::Len => {
                        stack.pop();
                        stack.push(SlotTy::Known(Ty::U64));
                    }
                    Builtin::Split => {
                        stack.pop();
                        stack.pop();
                        stack.push(SlotTy::Known(Ty::Split));
                    }
                    Builtin::UnpackSplit => {
                        stack.pop();
                        stack.extend([SlotTy::Known(Ty::Str); 2]);
                    }
                    Builtin::Index => {
                        let idx = stack.pop().unwrap();
                        lits.constrain(idx, Ty::U64);
                        stack.pop();
                        stack.push(SlotTy::Known(Ty::U8));
                    }
                    Builtin::Load32 => {
                        let idx = stack.pop().unwrap();
                        lits.constrain(idx, Ty::U64);
                        stack.pop();
                        stack.push(SlotTy::Known(Ty::U8x32));
                    }
                    Builtin::Slice => {
                        let end = stack.pop().unwrap();
                        let start = stack.pop().unwrap();
                        lits.constrain(start, Ty::U64);
                        lits.constrain(end, Ty::U64);
                        stack.pop();
                        stack.push(SlotTy::Known(Ty::Str));
                    }
                    Builtin::Cast(target) => {
                        stack.pop();
                        stack.push(SlotTy::Known(target));
                    }
                    Builtin::Zeros(ty) | Builtin::Ones(ty) => {
                        let v = stack.pop().unwrap();
                        lits.constrain(v, ty);
                        stack.push(SlotTy::Known(Ty::U64));
                    }
                    Builtin::Splat => {
                        let v = stack.pop().unwrap();
                        lits.constrain(v, Ty::U8);
                        stack.push(SlotTy::Known(Ty::U8x32));
                    }
                    Builtin::Bitmask => {
                        stack.pop();
                        stack.push(SlotTy::Known(Ty::U32));
                    }
                    Builtin::Assert => {
                        let v = stack.pop().unwrap();
                        lits.constrain(v, Ty::Bool);
                        stack.push(SlotTy::Known(Ty::Unit));
                    }
                },
                Op::Binary(bin, ty) => {
                    let b = stack.pop().unwrap();
                    let a = stack.pop().unwrap();
                    lits.constrain(a, *ty);
                    lits.constrain(b, *ty);
                    let out = match (bin, ty) {
                        (Bin::Eq, Ty::U8x32) | (Bin::And | Bin::Or, Ty::Mask) => Ty::Mask,
                        (Bin::Eq | Bin::Ne | Bin::Lt | Bin::Le | Bin::Gt | Bin::Ge, _) => Ty::Bool,
                        _ => *ty,
                    };
                    stack.push(SlotTy::Known(out));
                }
            }
            pc += 1;
            if pc >= f.code.len() {
                break;
            }
            if let Some(existing) = &mut entry[pc] {
                for (e, s) in existing.iter_mut().zip(stack.iter()) {
                    *e = lits.unify(*e, *s);
                }
                break;
            }
            entry[pc] = Some(stack.clone());
        }
    }
    let resolved_entry = entry
        .into_iter()
        .map(|opt| opt.map(|v| v.into_iter().map(|s| lits.resolve(s)).collect()))
        .collect();
    let num_types = (0..f.code.len())
        .map(|pc| lits.resolve(SlotTy::Lit(pc)))
        .collect();
    (resolved_entry, num_types)
}

fn rust_ty(ty: Option<Ty>) -> &'static str {
    match ty {
        Some(Ty::U8) => "u8",
        Some(Ty::U32) => "u32",
        Some(Ty::U64) => "u64",
        Some(Ty::I32) => "i32",
        Some(Ty::I64) => "i64",
        Some(Ty::Bool) => "bool",
        Some(Ty::Str) => "&'a str",
        Some(Ty::Split) => "(&'a str, &'a str)",
        Some(Ty::Unit) => "()",
        Some(Ty::U8x32 | Ty::Mask) => "[u8; 32]",
        None => "i128",
    }
}

fn ty_tag(ty: Option<Ty>) -> &'static str {
    match ty {
        Some(Ty::U8) => "u8",
        Some(Ty::U32) => "u32",
        Some(Ty::U64) => "u64",
        Some(Ty::I32) => "i32",
        Some(Ty::I64) => "i64",
        Some(Ty::Bool) => "b",
        Some(Ty::Str) => "s",
        Some(Ty::Split) => "parts",
        Some(Ty::Unit) => "u",
        Some(Ty::U8x32 | Ty::Mask) => "v",
        None => "n",
    }
}

fn default_val(ty: Option<Ty>) -> &'static str {
    match ty {
        Some(Ty::U8) => "0u8",
        Some(Ty::U32) => "0u32",
        Some(Ty::U64) => "0u64",
        Some(Ty::I32) => "0i32",
        Some(Ty::I64) => "0i64",
        Some(Ty::Bool) => "false",
        Some(Ty::Str) => "\"\"",
        Some(Ty::Split) => "(\"\", \"\")",
        Some(Ty::Unit) => "()",
        Some(Ty::U8x32 | Ty::Mask) => "[0u8; 32]",
        None => "0i128",
    }
}

fn format_num(n: i128, ty: Option<Ty>) -> String {
    match ty {
        Some(Ty::Unit) => "()".into(),
        Some(Ty::Bool) => if n != 0 { "true" } else { "false" }.into(),
        Some(Ty::U8) => format!("{n}u8"),
        Some(Ty::U32) => format!("{n}u32"),
        Some(Ty::U64) => format!("{n}u64"),
        Some(Ty::I32) if n < 0 => format!("({n}i32)"),
        Some(Ty::I32) => format!("{n}i32"),
        Some(Ty::I64) if n < 0 => format!("({n}i64)"),
        Some(Ty::I64) => format!("{n}i64"),
        None if n < 0 => format!("({n}i128)"),
        None => format!("{n}i128"),
        _ => unreachable!(),
    }
}

fn can_trap(op: &Op) -> bool {
    matches!(
        op,
        Op::Call(_)
            | Op::Binary(
                Bin::Add | Bin::Sub | Bin::Mul | Bin::Div | Bin::Rem | Bin::Shl | Bin::Shr,
                _
            )
            | Op::Builtin(
                Builtin::Index
                    | Builtin::Load32
                    | Builtin::Slice
                    | Builtin::Split
                    | Builtin::Cast(_)
                    | Builtin::Assert
                    | Builtin::Print(_)
                    | Builtin::Println(_)
            )
    )
}

fn emit_tick_batch(code: &mut String, lines: &[usize]) {
    let k = lines.len();
    if k == 0 {
        return;
    }
    if lines.iter().all(|&l| l == lines[0]) {
        writeln!(
            code,
            "if steps<{k}{{m.steps=steps;m.at=(NAME,{});return Err(\"step_budget_exceeded\");}}steps-={k};",
            lines[0]
        )
        .unwrap();
    } else {
        write!(code, "if steps<{k}{{m.steps=steps;m.at=(NAME,[").unwrap();
        for (i, l) in lines.iter().enumerate() {
            if i > 0 {
                code.push(',');
            }
            write!(code, "{l}").unwrap();
        }
        writeln!(
            code,
            "][steps]);return Err(\"step_budget_exceeded\");}}steps-={k};"
        )
        .unwrap();
    }
}

fn emit_function(code: &mut String, p: &Program, id: usize, f: &Function, needs_input: &mut bool) {
    let (entry_types, num_types) = infer_types(p, f);

    let mut leaders = vec![false; f.code.len()];
    if !f.code.is_empty() && entry_types[0].is_some() {
        leaders[0] = true;
    }
    for (pc, (_, op)) in f.code.iter().enumerate() {
        if entry_types[pc].is_none() {
            continue;
        }
        match *op {
            Op::Jump(to) | Op::JumpFalse(to) => {
                leaders[to] = true;
                if pc + 1 < f.code.len() && entry_types[pc + 1].is_some() {
                    leaders[pc + 1] = true;
                }
            }
            Op::Ret if pc + 1 < f.code.len() && entry_types[pc + 1].is_some() => {
                leaders[pc + 1] = true;
            }
            _ => {}
        }
    }

    // Collect join stack slots live at any basic block entry.
    let mut join_slots: BTreeSet<(usize, &'static str, &'static str, &'static str)> =
        BTreeSet::new();
    for (pc, is_leader) in leaders.iter().enumerate() {
        if *is_leader && let Some(types) = &entry_types[pc] {
            for (depth, &ty) in types.iter().enumerate() {
                join_slots.insert((depth, ty_tag(ty), rust_ty(ty), default_val(ty)));
            }
        }
    }

    write!(
        code,
        "#[allow(unused_variables,unused_mut,unused_parens,unused_assignments)]\n#[inline]\nfn g{id}<'a>(m: &mut Machine<'a>"
    )
    .unwrap();
    for (i, &ty) in f.local_types.iter().enumerate().take(f.params) {
        write!(code, ", mut v{i}: {}", rust_ty(Some(ty))).unwrap();
    }
    writeln!(
        code,
        ", depth: usize) -> Result<{}, &'static str> {{\n    if depth >= 64 {{ return Err(\"host_depth_limit\") }}\n    const NAME: &str = {:?};\n    let mut steps = m.steps;",
        rust_ty(Some(f.result)),
        f.name
    )
    .unwrap();
    for (i, &local_ty) in f.local_types.iter().enumerate().skip(f.params) {
        let ty = Some(local_ty);
        writeln!(
            code,
            "    let mut v{i}: {} = {};",
            rust_ty(ty),
            default_val(ty)
        )
        .unwrap();
    }
    for &(depth, tag, rty, def) in &join_slots {
        writeln!(code, "    let mut s{depth}_{tag}: {rty} = {def};").unwrap();
    }
    writeln!(code, "    let mut bb = 0usize;\n    loop {{ match bb {{").unwrap();

    let mut pc = 0;
    while pc < f.code.len() {
        if !leaders[pc] || entry_types[pc].is_none() {
            pc += 1;
            continue;
        }
        let block_start = pc;
        let mut block_end = pc + 1;
        while block_end < f.code.len() && !leaders[block_end] && entry_types[block_end].is_some() {
            block_end += 1;
        }
        writeln!(code, "{block_start} => {{").unwrap();
        let start_tys = entry_types[block_start].as_ref().unwrap();
        let mut stk: Vec<(String, Option<Ty>)> = start_tys
            .iter()
            .enumerate()
            .map(|(d, &ty)| (format!("s{d}_{}", ty_tag(ty)), ty))
            .collect();
        let mut tmp = 0usize;

        let mut seg_start = block_start;
        while seg_start < block_end {
            let mut seg_end = seg_start;
            while seg_end < block_end {
                let is_trap = can_trap(&f.code[seg_end].1);
                seg_end += 1;
                if is_trap {
                    break;
                }
            }
            let lines: Vec<usize> = f.code[seg_start..seg_end].iter().map(|(l, _)| *l).collect();
            emit_tick_batch(code, &lines);

            for cur in seg_start..seg_end {
                let (line, op) = &f.code[cur];
                match op {
                    Op::Num(n) => {
                        let ty = num_types[cur];
                        stk.push((format_num(*n, ty), ty));
                    }
                    Op::Str(text) => {
                        stk.push((format!("{text:?}"), Some(Ty::Str)));
                    }
                    Op::Load(i) => {
                        let ty = Some(f.local_types[*i]);
                        let name = format!("t{tmp}");
                        tmp += 1;
                        writeln!(code, "let {name}=v{i};").unwrap();
                        stk.push((name, ty));
                    }
                    Op::Store(i) => {
                        let (val, _) = stk.pop().unwrap();
                        writeln!(code, "v{i}={val};").unwrap();
                    }
                    Op::Drop => {
                        stk.pop();
                    }
                    Op::Jump(to) => {
                        let target_tys = entry_types[*to].as_ref().unwrap();
                        for (d, ((val, _), &ty)) in stk.iter().zip(target_tys.iter()).enumerate() {
                            let slot = format!("s{d}_{}", ty_tag(ty));
                            if *val != slot {
                                writeln!(code, "{slot}={val};").unwrap();
                            }
                        }
                        writeln!(code, "bb={to};continue;").unwrap();
                    }
                    Op::JumpFalse(to) => {
                        let (cond, _) = stk.pop().unwrap();
                        let target_tys = entry_types[*to].as_ref().unwrap();
                        for (d, ((val, _), &ty)) in stk.iter().zip(target_tys.iter()).enumerate() {
                            let slot = format!("s{d}_{}", ty_tag(ty));
                            if *val != slot {
                                writeln!(code, "{slot}={val};").unwrap();
                            }
                        }
                        writeln!(code, "bb=if {cond}{{{}}}else{{{to}}};continue;", cur + 1)
                            .unwrap();
                    }
                    Op::Ret => {
                        let (val, _) = stk.pop().unwrap();
                        writeln!(code, "m.steps=steps;return Ok({val});").unwrap();
                    }
                    Op::Call(to) => {
                        let callee = &p.functions[*to];
                        let base = stk.len() - callee.params;
                        let args: Vec<(String, Option<Ty>)> = stk.drain(base..).collect();
                        let name = format!("t{tmp}");
                        tmp += 1;
                        writeln!(
                            code,
                            "if depth+1>=64{{m.steps=steps;m.at=(NAME,{line});return Err(\"host_depth_limit\");}}m.steps=steps;"
                        )
                        .unwrap();
                        write!(code, "let {name}=g{to}(m").unwrap();
                        for (a, _) in args {
                            write!(code, ",{a}").unwrap();
                        }
                        writeln!(code, ",depth+1)?;steps=m.steps;").unwrap();
                        stk.push((name, Some(callee.result)));
                    }
                    Op::Tool { .. } => unreachable!("native compilation excludes Pi effects"),
                    Op::Builtin(b) => {
                        *needs_input |= matches!(b, Builtin::Input);
                        let name = format!("t{tmp}");
                        tmp += 1;
                        match *b {
                            Builtin::Input => {
                                writeln!(code, "let {name}=m.input;").unwrap();
                                stk.push((name, Some(Ty::Str)));
                            }
                            Builtin::Print(ty) | Builtin::Println(ty) => {
                                let (val, _) = stk.pop().unwrap();
                                let nl = matches!(b, Builtin::Println(_));
                                let helper = match ty {
                                    Ty::Str => "write_str",
                                    Ty::Bool => "write_bool",
                                    _ => "write_disp",
                                };
                                writeln!(
                                    code,
                                    "machine::{helper}(&mut m.output,{val},{nl}).map_err(|e|{{m.at=(NAME,{line});e}})?;"
                                )
                                .unwrap();
                                stk.push(("()".into(), Some(Ty::Unit)));
                            }
                            Builtin::Len => {
                                let (val, _) = stk.pop().unwrap();
                                writeln!(code, "let {name}={val}.len() as u64;").unwrap();
                                stk.push((name, Some(Ty::U64)));
                            }
                            Builtin::Split => {
                                let (sep, _) = stk.pop().unwrap();
                                let (text, _) = stk.pop().unwrap();
                                writeln!(code, "if {sep}.is_empty(){{m.at=(NAME,{line});return Err(\"empty_separator\");}}let {name}=({text},{sep});").unwrap();
                                stk.push((name, Some(Ty::Split)));
                            }
                            Builtin::UnpackSplit => {
                                let (parts, _) = stk.pop().unwrap();
                                stk.push((format!("{parts}.0"), Some(Ty::Str)));
                                stk.push((format!("{parts}.1"), Some(Ty::Str)));
                            }
                            Builtin::Index => {
                                let (idx, _) = stk.pop().unwrap();
                                let (text, _) = stk.pop().unwrap();
                                writeln!(
                                    code,
                                    "let {name}=machine::index({text},{idx}).map_err(|e|{{m.at=(NAME,{line});e}})?;"
                                )
                                .unwrap();
                                stk.push((name, Some(Ty::U8)));
                            }
                            Builtin::Load32 => {
                                let (idx, _) = stk.pop().unwrap();
                                let (text, _) = stk.pop().unwrap();
                                writeln!(
                                    code,
                                    "let {name}=machine::load32({text},{idx}).map_err(|e|{{m.at=(NAME,{line});e}})?;"
                                )
                                .unwrap();
                                stk.push((name, Some(Ty::U8x32)));
                            }
                            Builtin::Slice => {
                                let (end, _) = stk.pop().unwrap();
                                let (start, _) = stk.pop().unwrap();
                                let (text, _) = stk.pop().unwrap();
                                writeln!(
                                    code,
                                    "let {name}=machine::slice({text},{start},{end}).map_err(|e|{{m.at=(NAME,{line});e}})?;"
                                )
                                .unwrap();
                                stk.push((name, Some(Ty::Str)));
                            }
                            Builtin::Cast(target) => {
                                let (val, src) = stk.pop().unwrap();
                                if src == Some(target) {
                                    stk.push((val, Some(target)));
                                } else {
                                    let dst = rust_ty(Some(target));
                                    writeln!(
                                        code,
                                        "let {name}=<{dst}>::try_from({val}).map_err(|_|{{m.at=(NAME,{line});\"integer_overflow\"}})?;"
                                    )
                                    .unwrap();
                                    stk.push((name, Some(target)));
                                }
                            }
                            Builtin::Ones(_) => {
                                let (val, _) = stk.pop().unwrap();
                                writeln!(code, "let {name}={val}.count_ones() as u64;").unwrap();
                                stk.push((name, Some(Ty::U64)));
                            }
                            Builtin::Zeros(_) => {
                                let (val, _) = stk.pop().unwrap();
                                writeln!(code, "let {name}={val}.trailing_zeros() as u64;")
                                    .unwrap();
                                stk.push((name, Some(Ty::U64)));
                            }
                            Builtin::Splat => {
                                let (val, _) = stk.pop().unwrap();
                                writeln!(code, "let {name}=[{val};32];").unwrap();
                                stk.push((name, Some(Ty::U8x32)));
                            }
                            Builtin::Bitmask => {
                                let (val, _) = stk.pop().unwrap();
                                writeln!(code, "let {name}=machine::bitmask({val});").unwrap();
                                stk.push((name, Some(Ty::U32)));
                            }
                            Builtin::Assert => {
                                let (val, _) = stk.pop().unwrap();
                                writeln!(
                                    code,
                                    "if !{val}{{m.at=(NAME,{line});return Err(\"assertion_failed\");}}"
                                )
                                .unwrap();
                                stk.push(("()".into(), Some(Ty::Unit)));
                            }
                        }
                    }
                    Op::Binary(bin, ty) => {
                        let (b, _) = stk.pop().unwrap();
                        let (a, _) = stk.pop().unwrap();
                        let name = format!("t{tmp}");
                        tmp += 1;
                        let out_ty = match (bin, ty) {
                            (Bin::Eq, Ty::U8x32) => {
                                writeln!(code, "let {name}=machine::eq32({a},{b});").unwrap();
                                Ty::Mask
                            }
                            (Bin::And, Ty::Mask) => {
                                writeln!(code, "let {name}=machine::and32({a},{b});").unwrap();
                                Ty::Mask
                            }
                            (Bin::Or, Ty::Mask) => {
                                writeln!(code, "let {name}=machine::or32({a},{b});").unwrap();
                                Ty::Mask
                            }
                            (Bin::Eq, _) => {
                                writeln!(code, "let {name}={a}=={b};").unwrap();
                                Ty::Bool
                            }
                            (Bin::Ne, _) => {
                                writeln!(code, "let {name}={a}!={b};").unwrap();
                                Ty::Bool
                            }
                            (Bin::Lt, _) => {
                                writeln!(code, "let {name}={a}<{b};").unwrap();
                                Ty::Bool
                            }
                            (Bin::Le, _) => {
                                writeln!(code, "let {name}={a}<={b};").unwrap();
                                Ty::Bool
                            }
                            (Bin::Gt, _) => {
                                writeln!(code, "let {name}={a}>{b};").unwrap();
                                Ty::Bool
                            }
                            (Bin::Ge, _) => {
                                writeln!(code, "let {name}={a}>={b};").unwrap();
                                Ty::Bool
                            }
                            (Bin::Add, _) => {
                                writeln!(
                                    code,
                                    "let {name}={a}.checked_add({b}).ok_or_else(||{{m.at=(NAME,{line});\"integer_overflow\"}})?;"
                                )
                                .unwrap();
                                *ty
                            }
                            (Bin::Sub, _) => {
                                writeln!(
                                    code,
                                    "let {name}={a}.checked_sub({b}).ok_or_else(||{{m.at=(NAME,{line});\"integer_overflow\"}})?;"
                                )
                                .unwrap();
                                *ty
                            }
                            (Bin::Mul, _) => {
                                writeln!(
                                    code,
                                    "let {name}={a}.checked_mul({b}).ok_or_else(||{{m.at=(NAME,{line});\"integer_overflow\"}})?;"
                                )
                                .unwrap();
                                *ty
                            }
                            (Bin::Div, _) => {
                                writeln!(
                                    code,
                                    "if {b}==0{{m.at=(NAME,{line});return Err(\"division_by_zero\");}}let {name}={a}.checked_div({b}).ok_or_else(||{{m.at=(NAME,{line});\"integer_overflow\"}})?;"
                                )
                                .unwrap();
                                *ty
                            }
                            (Bin::Rem, _) => {
                                if matches!(ty, Ty::I32 | Ty::I64) {
                                    let rty = rust_ty(Some(*ty));
                                    writeln!(
                                        code,
                                        "if {b}==0{{m.at=(NAME,{line});return Err(\"division_by_zero\");}}let {name}=if {a}=={rty}::MIN&&{b}==-1{{0}}else{{{a}%{b}}};"
                                    )
                                    .unwrap();
                                } else {
                                    writeln!(
                                        code,
                                        "if {b}==0{{m.at=(NAME,{line});return Err(\"division_by_zero\");}}let {name}={a}%{b};"
                                    )
                                    .unwrap();
                                }
                                *ty
                            }
                            (Bin::And, _) => {
                                writeln!(code, "let {name}={a}&{b};").unwrap();
                                *ty
                            }
                            (Bin::Or, _) => {
                                writeln!(code, "let {name}={a}|{b};").unwrap();
                                *ty
                            }
                            (Bin::Xor, _) => {
                                writeln!(code, "let {name}={a}^{b};").unwrap();
                                *ty
                            }
                            (Bin::Shl | Bin::Shr, _) => {
                                let width = match ty {
                                    Ty::U8 => 8,
                                    Ty::U32 | Ty::I32 => 32,
                                    Ty::U64 | Ty::I64 => 64,
                                    _ => unreachable!(),
                                };
                                let signed = matches!(ty, Ty::I32 | Ty::I64);
                                let check = if signed {
                                    format!("{b}<0||{b}>={width}")
                                } else {
                                    format!("{b}>={width}")
                                };
                                let op_fn = if matches!(bin, Bin::Shl) {
                                    "wrapping_shl"
                                } else {
                                    "wrapping_shr"
                                };
                                writeln!(
                                    code,
                                    "if {check}{{m.at=(NAME,{line});return Err(\"shift_out_of_bounds\");}}let {name}={a}.{op_fn}({b} as u32);"
                                )
                                .unwrap();
                                *ty
                            }
                        };
                        stk.push((name, Some(out_ty)));
                    }
                }
            }
            seg_start = seg_end;
        }
        // If block fell through without an explicit terminator, transition to block_end.
        let terminated = matches!(
            f.code[block_end - 1].1,
            Op::Jump(_) | Op::JumpFalse(_) | Op::Ret
        );
        if !terminated {
            let target_tys = entry_types[block_end].as_ref().unwrap();
            for (d, ((val, _), &ty)) in stk.iter().zip(target_tys.iter()).enumerate() {
                let slot = format!("s{d}_{}", ty_tag(ty));
                if *val != slot {
                    writeln!(code, "{slot}={val};").unwrap();
                }
            }
            writeln!(code, "bb={block_end};").unwrap();
        }
        writeln!(code, "}}").unwrap();
        pc = block_end;
    }
    writeln!(code, "_=>unreachable!()}}}}}}").unwrap();
}

// Both targets use the same checked functions. Only the executable touches stdio.
fn native_functions(p: &Program) -> (String, bool) {
    let mut code = format!(
        "#[allow(dead_code)]\npub mod ir {{ {} }}\n#[allow(dead_code)]\npub mod machine {{ {} }}\nuse machine::Machine;\n",
        include_str!("ir.rs"),
        include_str!("backend/machine.rs")
    );
    let mut needs_input = false;
    for (id, f) in p.functions.iter().enumerate() {
        emit_function(&mut code, p, id, f, &mut needs_input);
    }
    (code, needs_input)
}

pub fn library(p: &Program) -> String {
    let (mut code, _) = native_functions(p);
    writeln!(
        code,
        r#"pub fn run(input: &str, steps: usize) -> Result<String, &'static str> {{
    let mut m = Machine {{ input, output: String::new(), steps, at: ("main", 0) }};
    g{}(&mut m, 0)?;
    Ok(m.output)
}}"#,
        p.main
    )
    .unwrap();
    code
}

pub fn native(p: &Program) -> String {
    let (mut code, needs_input) = native_functions(p);
    let input = if needs_input {
        "std::io::read_to_string(std::io::stdin())?"
    } else {
        "String::new()"
    };
    writeln!(code,r#"fn main()->std::io::Result<()>{{
        let input={input};
        let mut m=Machine{{input:&input,output:String::new(),steps:usize::MAX,at:("main",0)}};
        if let Err(e)=g{}(&mut m,0){{eprintln!("blood trap: {{e}} in {{}} at line {{}}",m.at.0,m.at.1);std::process::exit(101)}}
        std::io::Write::write_all(&mut std::io::stdout(),m.output.as_bytes())
    }}"#,p.main).unwrap();
    code
}
