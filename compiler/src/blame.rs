use bloodc::ir::{Op, Program};
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::Path;
use std::process::Command;

fn table(program: &Program) -> Vec<u8> {
    let mut entries = Vec::new();
    for f in &program.functions {
        // The release IDs are opaque. Local fingerprints cover IR, not line numbers or slots in the function table.
        let mut hash = 0xcbf29ce484222325u64;
        let mut feed = |text: &str| {
            for byte in text.bytes().chain([0]) {
                hash = (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3);
            }
        };
        feed(&f.name);
        feed(&f.params.to_string());
        for (_, op) in &f.code {
            match op {
                Op::Call(id) => feed(&format!("Call({})", program.functions[*id].name)),
                _ => feed(&format!("{op:?}")),
            }
        }
        entries.push((hash & 0xffff_ffff_ffff, &f.name));
    }
    entries.sort_unstable();
    entries
        .into_iter()
        .flat_map(|(id, name)| format!("local.{name}#{id:012x}\0").into_bytes())
        .collect()
}

pub fn attach(program: &Program, rustc: &mut Command, staged: &Path) -> io::Result<()> {
    let path = staged.with_extension("blame");
    fs::write(&path, table(program))?;
    for value in [
        OsString::from("-sectcreate"),
        "__TEXT".into(),
        "__blood_blame".into(),
        path.into_os_string(),
    ] {
        let mut arg = OsString::from("link-arg=");
        arg.push(value);
        rustc.args(["-C", "link-arg=-Xlinker", "-C"]).arg(arg);
    }
    Ok(())
}

#[test]
fn stable_when_functions_move() {
    let a = bloodc::compile("fn main(){ f() } fn f(){}").unwrap();
    let b = bloodc::compile("fn f(){}\nfn main(){ f() }").unwrap();
    let c = bloodc::compile("fn f(){ assert(true) } fn main(){ f() }").unwrap();
    assert_eq!(table(&a), table(&b));
    assert_ne!(table(&b), table(&c));
}
