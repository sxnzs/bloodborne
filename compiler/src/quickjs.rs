use crate::ir::{Bin, Builtin, Function, Op, Program, Ty};
use std::fmt::Write;

fn literal(value: &str) -> String {
    let mut out = String::from("\"");
    for unit in value.encode_utf16() {
        match unit {
            32..=126 if unit != 34 && unit != 92 => out.push(unit as u8 as char),
            _ => write!(out, "\\u{unit:04x}").unwrap(),
        }
    }
    out.push('"');
    out
}

fn checked(expr: &str, ty: Ty) -> String {
    let (min, max) = ty.range().expect("integer IR type");
    format!("checked({expr},{min}n,{max}n)")
}

fn binary(op: Bin, ty: Ty) -> String {
    use Bin::*;
    let token = match op {
        Add => "+",
        Sub => "-",
        Mul => "*",
        Div => "/",
        Rem => "%",
        And => "&",
        Or => "|",
        Xor => "^",
        Shl => "<<",
        Shr => ">>",
        Eq => "===",
        Ne => "!==",
        Lt => "<",
        Le => "<=",
        Gt => ">",
        Ge => ">=",
    };
    if matches!(ty, Ty::U8x32 | Ty::Mask) {
        let expr = format!("x {token} b[i]");
        let lane = if matches!(op, Eq | Ne | Lt | Le | Gt | Ge) {
            format!("({expr})?255:0")
        } else {
            expr
        };
        return format!("a.map((x,i)=>{lane})");
    }
    if ty == Ty::Str {
        return format!("BigInt(a.text {token} b.text)");
    }
    match op {
        Eq | Ne | Lt | Le | Gt | Ge => format!("BigInt(a {token} b)"),
        Div | Rem => checked(&format!("a {token} divisor(b)"), ty),
        Shl | Shr => {
            let (min, max) = ty.range().unwrap();
            let width = (max - min).count_ones();
            let cast = if min == 0 { "asUintN" } else { "asIntN" };
            format!("BigInt.{cast}({width},a {token} shift(b,{width}n))")
        }
        And | Or | Xor => format!("a {token} b"),
        _ => checked(&format!("a {token} b"), ty),
    }
}

fn builtin(b: Builtin) -> String {
    use Builtin::*;
    match b {
        Input => "s.push(stdin);".into(),
        Print(ty) | Println(ty) => {
            let expr = match ty {
                Ty::Bool => "Boolean(s.pop())",
                Ty::Str => "s.pop().text",
                _ => "s.pop()",
            };
            format!("s.push(write({expr},{}));", matches!(b, Println(_)))
        }
        Len => "s.push(BigInt(s.pop().data.length));".into(),
        Split => "b=s.pop();if(!b.data.length)trap('empty_separator');s.push([s.pop(),b]);".into(),
        UnpackSplit => "s.push(...s.pop());".into(),
        Index | Load32 => {
            let width = if matches!(b, Index) { 1 } else { 32 };
            format!("b=s.pop();s.push(read(s.pop(),b,{width}));")
        }
        Slice => "b=s.pop();a=s.pop();s.push(slice(s.pop(),a,b));".into(),
        Cast(ty) => format!("s.push({});", checked("s.pop()", ty)),
        Ones(ty) => {
            let (min, max) = ty.range().unwrap();
            format!(
                "a=s.pop()&{}n;b=0n;while(a){{a&=a-1n;++b}}s.push(b);",
                max - min
            )
        }
        Zeros(ty) => {
            let (min, max) = ty.range().unwrap();
            let width = (max - min).count_ones();
            format!("s.push(zeros(s.pop(),{width}n));")
        }
        Splat => "s.push(new Uint8Array(32).fill(Number(s.pop())));".into(),
        Bitmask => "s.push(bitmask(s.pop()));".into(),
        Assert => "if(!s.pop())trap('assertion_failed');s.push(0n);".into(),
    }
}

// A fallthrough proof is invalid at any join, or after either local is assigned.
fn proven_reads(f: &Function) -> Vec<bool> {
    let mut joins = vec![false; f.code.len() + 1];
    for (_, op) in &f.code {
        if let Op::Jump(to) | Op::JumpFalse(to) = op {
            joins[*to] = true;
        }
    }
    let mut proven = vec![false; f.code.len()];
    let mut bound = None;
    let mut start = 0;
    for (pc, (_, op)) in f.code.iter().enumerate() {
        if joins[pc] {
            start = pc;
            bound = None;
        }
        let prior = &f.code[start..pc];
        match op {
            Op::JumpFalse(_) => {
                bound = match prior {
                    [
                        ..,
                        (_, Op::Load(i)),
                        (_, Op::Load(s)),
                        (_, Op::Builtin(Builtin::Len)),
                        (_, Op::Binary(Bin::Lt, Ty::U64)),
                    ] => Some((*s, *i, 1)),
                    [
                        ..,
                        (_, Op::Load(i)),
                        (_, Op::Num(n)),
                        (_, Op::Binary(Bin::Add, Ty::U64)),
                        (_, Op::Load(s)),
                        (_, Op::Builtin(Builtin::Len)),
                        (_, Op::Binary(Bin::Le, Ty::U64)),
                    ] => Some((*s, *i, *n)),
                    _ => None,
                };
                start = pc + 1;
            }
            Op::Jump(_) | Op::Ret => {
                bound = None;
                start = pc + 1;
            }
            Op::Store(slot) if bound.is_some_and(|(s, i, _)| *slot == s || *slot == i) => {
                bound = None
            }
            Op::Builtin(Builtin::Index | Builtin::Load32) => {
                if let [.., (_, Op::Load(s)), (_, Op::Load(i))] = prior {
                    let width = if matches!(op, Op::Builtin(Builtin::Index)) {
                        1
                    } else {
                        32
                    };
                    proven[pc] = bound
                        .is_some_and(|(data, index, n)| data == *s && index == *i && n >= width);
                }
            }
            _ => {}
        }
    }
    proven
}

pub fn javascript(program: &Program) -> Result<String, String> {
    emit(program, false)
}

pub fn pi_script(source: &str) -> Result<String, String> {
    let program = crate::compile_pi(source)?;
    emit(&program, true)
}

fn emit(program: &Program, pi: bool) -> Result<String, String> {
    let (prefix, wait) = if pi { ("async ", "await ") } else { ("", "") };
    let mut out = if pi {
        String::from("return await (async (input) => {\n")
    } else {
        String::from("((input) => {\n")
    };
    out.push_str(include_str!("runtime.js"));
    if pi {
        let host = include_str!("../pi/host.js")
            .strip_prefix("export default ")
            .expect("Pi host factory");
        out.push_str(host);
        out.push_str("const invoke = createHost(tools, bytes, trap);\n");
    }
    let mut pool = Vec::new();
    for (id, f) in program.functions.iter().enumerate() {
        let proven = proven_reads(f);
        let name = literal(&f.name);
        writeln!(out, "const name{id}={name};").unwrap();
        writeln!(out, "{prefix}function f{id}(v){{if(++depth>64)trap('host_depth_limit');v.length={};const s=[];let pc=0,a,b;for(;;)switch(pc){{", f.locals).unwrap();
        for (pc, (line, op)) in f.code.iter().enumerate() {
            write!(out, "case {pc}:tick(name{id},{line});").unwrap();
            let code = match op {
                Op::Num(n) => format!("s.push({n}n);"),
                Op::Str(text) => {
                    let i = pool.len();
                    pool.push(literal(text));
                    format!("s.push(k{i});")
                }
                Op::Load(n) => format!("s.push(v[{n}]);"),
                Op::Store(n) => format!("v[{n}]=s.pop();"),
                Op::Drop => "s.pop();".into(),
                Op::Jump(to) => format!("pc={to};continue;"),
                Op::JumpFalse(to) => format!("if(!s.pop()){{pc={to};continue;}}"),
                Op::Call(target) => {
                    let arity = program.functions[*target].params;
                    format!("s.push({wait}f{target}(s.splice(s.length-{arity},{arity})));")
                }
                Op::Tool { name, argc, piped } => {
                    if !pi {
                        return Err("tool calls require emit-pi".into());
                    }
                    let key = literal(name);
                    format!("s.push(await invoke({key},s.splice(s.length-{argc},{argc}),{piped}));")
                }
                Op::Builtin(Builtin::Index) if proven[pc] => {
                    "b=Number(s.pop());s.push(BigInt(s.pop().data[b]));".into()
                }
                Op::Builtin(Builtin::Load32) if proven[pc] => {
                    "b=Number(s.pop());s.push(s.pop().data.subarray(b,b+32));".into()
                }
                Op::Builtin(b) => builtin(*b),
                Op::Binary(op, ty) => format!("b=s.pop();a=s.pop();s.push({});", binary(*op, *ty)),
                Op::Ret => "--depth;return s.pop()??0n;".into(),
            };
            writeln!(out, "{code}").unwrap();
        }
        out.push_str("default:trap('invalid_instruction');}}\n");
    }
    for (index, value) in pool.iter().enumerate() {
        writeln!(out, "const k{index}=bytes({value});").unwrap();
    }
    let invoke = if pi { "();" } else { "" };
    writeln!(out, "{wait}f{}([]);return output;}}){invoke}", program.main).unwrap();
    if out.len() > 1_048_576 {
        return Err("generated JavaScript exceeds 1 MiB".into());
    }
    Ok(out)
}
