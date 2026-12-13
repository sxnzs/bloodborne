pub(crate) mod machine;

use crate::ir::{Builtin, Op, Program};
use machine::{Machine, Value, binary};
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

pub fn native(p: &Program) -> String {
    let mut code = format!(
        "pub mod ir {{ {} }}\npub mod machine {{ {} }}\nuse machine::{{Machine,Value}};\n",
        include_str!("ir.rs"),
        include_str!("backend/machine.rs")
    );
    let mut needs_input = false;
    for (id, f) in p.functions.iter().enumerate() {
        writeln!(code, r#"pub fn f{id}<'a>(m: &mut Machine<'a>, mut v: Vec<Value<'a>>, depth: usize) -> Result<Value<'a>, &'static str> {{
    if depth >= 64 {{ return Err("host_depth_limit") }}
    const NAME: &str = {:?};
    v.resize({}, Value::Num(0));
    let mut s: Vec<Value<'a>> = vec![];
    let mut pc = 0usize;
    loop {{ match pc {{"#, f.name, f.locals).unwrap();
        for (pc, (line, op)) in f.code.iter().enumerate() {
            write!(code, "{pc}=>{{m.tick(NAME,{line})?;").unwrap();
            let step = match op {
                Op::Num(x) => format!("s.push(Value::Num({x}));"),
                Op::Str(x) => format!("s.push(Value::Text({x:?}));"),
                Op::Load(n) => format!("s.push(v[{n}]);"),
                Op::Store(n) => format!("v[{n}]=s.pop().unwrap();"),
                Op::Drop => "s.pop();".into(),
                Op::Jump(to) => format!("pc={to};continue;"),
                Op::JumpFalse(to) => {
                    format!("if s.pop().unwrap().number()?==0{{pc={to};continue;}}")
                }
                Op::Call(to) => format!(
                    "let args=s.split_off(s.len()-{});s.push(f{to}(m,args,depth+1)?);",
                    p.functions[*to].params
                ),
                Op::Tool { .. } => unreachable!("native compilation excludes Pi effects"),
                Op::Builtin(b) => {
                    needs_input |= matches!(b, Builtin::Input);
                    let arg = match b {
                        Builtin::Print(t) => format!("Print(ir::Ty::{t:?})"),
                        Builtin::Println(t) => format!("Println(ir::Ty::{t:?})"),
                        Builtin::Zeros(t) => format!("Zeros(ir::Ty::{t:?})"),
                        Builtin::Cast(t) => format!("Cast(ir::Ty::{t:?})"),
                        _ => format!("{b:?}"),
                    };
                    format!("m.builtin(&mut s,ir::Builtin::{arg})?;")
                }
                Op::Binary(b, t) => {
                    format!("machine::binary(&mut s,ir::Bin::{b:?},ir::Ty::{t:?})?;")
                }
                Op::Ret => "return Ok(s.pop().unwrap());".into(),
            };
            let next = if matches!(op, Op::Jump(_) | Op::Ret) {
                ""
            } else {
                "pc+=1;"
            };
            writeln!(code, "{step}{next}}}").unwrap();
        }
        code.push_str("_=>unreachable!()}}}\n");
    }
    let input = if needs_input {
        "std::io::read_to_string(std::io::stdin())?"
    } else {
        "String::new()"
    };
    writeln!(code,r#"fn main()->std::io::Result<()>{{
        let input={input};
        let mut m=Machine{{input:&input,output:String::new(),steps:usize::MAX,at:("main",0)}};
        if let Err(e)=f{}(&mut m,vec![],0){{eprintln!("blood trap: {{e}} in {{}} at line {{}}",m.at.0,m.at.1);std::process::exit(101)}}
        std::io::Write::write_all(&mut std::io::stdout(),m.output.as_bytes())
    }}"#,p.main).unwrap();
    code
}
