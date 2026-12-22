mod backend;
mod batch;
#[cfg(target_os = "macos")]
mod blame;
mod pi_host;
use bloodc::{compile, ir, quickjs};

use std::env;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

const HELP: &str = "bloodc 0.1.0 (independent Blood subset)
  bloodc check FILE              Check types and effects
  bloodc ir FILE                 Disassemble typed bytecode
  bloodc emit-js FILE            Compile to a JavaScript function (input) => output
  bloodc emit-pi FILE            Compile a Blood script for Pi Code Mode
  bloodc emit-plan FILE          Emit a restricted Dream search graph as JSON
  bloodc emit-rust FILE          Show the native backend's Rust source
  bloodc emit-lib FILE           Emit a Rust library with bounded run(input, steps)
  bloodc build FILE [-o PATH]    Compile an executable with rustc
  bloodc run FILE                Run bounded bytecode with stdin as input
  bloodc vm -                    Read source on stdin, data from BLOOD_INPUT
  bloodc pi-vm -                 Run Code Mode via the Pi JSON lines host
  bloodc batch -                 Compile once for framed stdin inputs (OpenCode)
Use - for source on stdin; run - uses BLOOD_INPUT like vm -.";

fn read(reader: impl Read, limit: usize) -> Result<String, String> {
    let mut text = String::new();
    reader
        .take(limit as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() > limit {
        return Err(format!("exceeds {limit} bytes"));
    }
    Ok(text)
}

fn build(program: &ir::Program, source: &str, path: &Path) -> Result<(), String> {
    if path.is_symlink() {
        return Err("refusing symlink output".into());
    }
    if path.try_exists().map_err(|e| e.to_string())? {
        let out = path.canonicalize().map_err(|e| e.to_string())?;
        if source != "-" && fs::canonicalize(source).as_ref().ok() == Some(&out) {
            return Err("refusing to overwrite source".into());
        }
        if !path.is_file() {
            return Err("expected regular output file".into());
        }
    }
    let output = std::path::absolute(path).map_err(|e| e.to_string())?;
    let parent = output.parent().ok_or("invalid output path")?;
    let stage = parent.join(format!(".bloodc-{}", std::process::id()));
    fs::create_dir(&stage).map_err(|e| format!("cannot stage executable: {e}"))?;
    let staged = stage.join("program");
    let result = link(program, &staged).and_then(|()| {
        fs::rename(&staged, &output).map_err(|e| format!("cannot install executable: {e}"))
    });
    let _ = fs::remove_dir_all(stage);
    result
}

fn link(program: &ir::Program, output: &Path) -> Result<(), String> {
    let src = backend::native(program);
    let mut command = Command::new("rustc");
    #[cfg(target_os = "macos")]
    blame::attach(program, &mut command, output).map_err(|e| e.to_string())?;
    let mut rustc = command
        .args([
            "--edition=2024",
            "--crate-name",
            "blood_program",
            "-Funsafe-code",
            "-C",
            "overflow-checks=yes",
            "-O",
            "-o",
        ])
        .arg(output)
        .arg("-")
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot launch rustc: {e}"))?;
    let sent = rustc.stdin.take().unwrap().write_all(src.as_bytes());
    let status = rustc.wait().map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("native compilation failed: {status}"));
    }
    sent.map_err(|e| e.to_string())
}

fn cli() -> Result<ExitCode, String> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    let Some(command) = args.first() else {
        println!("{HELP}");
        return Ok(ExitCode::SUCCESS);
    };
    match command.as_str() {
        "-h" | "--help" => {
            println!("{HELP}");
            return Ok(ExitCode::SUCCESS);
        }
        "-V" | "--version" => {
            println!("{}", HELP.lines().next().unwrap());
            return Ok(ExitCode::SUCCESS);
        }
        "check" | "ir" | "emit-js" | "emit-pi" | "emit-rust" | "build" | "run" | "vm" | "batch"
        | "pi-vm" | "emit-plan" | "emit-lib" => {}
        _ => return Err(HELP.into()),
    }
    if args.len() != 2 && !(command == "build" && args.len() == 4 && args[2] == "-o") {
        return Err(HELP.into());
    }
    let file = &args[1];
    if matches!(command.as_str(), "vm" | "batch" | "pi-vm") && file != "-" {
        return Err("VM entrypoints require stdin (-), not a path".into());
    }
    if command == "pi-vm" {
        pi_host::serve()?;
        return Ok(ExitCode::SUCCESS);
    }
    if command == "batch" {
        return batch::run(&read(io::stdin(), 2 * 32768 + 128)?);
    }
    let limit = match command.as_str() {
        "vm" => 32768,
        "emit-plan" => 65536,
        _ => 1024 * 1024,
    };
    let source = if file == "-" {
        read(io::stdin(), limit)
    } else {
        fs::File::open(file)
            .map_err(|e| e.to_string())
            .and_then(|f| read(f, limit))
    }
    .map_err(|e| format!("{file}: {e}"))?;
    if command == "emit-plan" {
        let plan = bloodc::plan::compile(&source).map_err(|e| format!("{file}:{e}"))?;
        println!("{plan}");
        return Ok(ExitCode::SUCCESS);
    }
    if command == "emit-pi" {
        let js = quickjs::pi_script(&source).map_err(|e| format!("{file}:{e}"))?;
        io::stdout()
            .write_all(js.as_bytes())
            .map_err(|e| e.to_string())?;
        return Ok(ExitCode::SUCCESS);
    }
    let program = compile(&source).map_err(|e| format!("{file}:{e}"))?;
    match command.as_str() {
        "check" => println!("OK: {} functions", program.functions.len()),
        "ir" => {
            for (i, f) in program.functions.iter().enumerate() {
                println!(
                    "fn {i} {} ({} params, {} slots)",
                    f.name, f.params, f.locals
                );
                for (pc, (line, op)) in f.code.iter().enumerate() {
                    println!("  {pc:04}  line {line:4}  {op:?}");
                }
            }
        }
        "emit-js" => {
            let js = quickjs::javascript(&program)?;
            io::stdout()
                .write_all(js.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        "emit-rust" => print!("{}", backend::native(&program)),
        "emit-lib" => print!("{}", backend::library(&program)),
        "build" => {
            let path = match args.get(3) {
                Some(p) => PathBuf::from(p),
                None if file.ends_with(".blood") => Path::new(file).with_extension(""),
                None => PathBuf::from("a.out"),
            };
            build(&program, file, &path)?;
        }
        "run" | "vm" => {
            let input = if file == "-" || command == "vm" {
                match env::var("BLOOD_INPUT") {
                    Ok(data) => data,
                    Err(env::VarError::NotPresent) => String::new(),
                    Err(env::VarError::NotUnicode(_)) => {
                        return Err("BLOOD_INPUT must be UTF-8".into());
                    }
                }
            } else if program.functions.iter().any(|f| {
                f.code
                    .iter()
                    .any(|(_, op)| matches!(op, ir::Op::Builtin(ir::Builtin::Input)))
            }) {
                read(io::stdin(), limit)?
            } else {
                String::new()
            };
            if input.len() > limit {
                return Err("input limit exceeded".into());
            }
            match backend::run(&program, &input) {
                Ok(text) => io::stdout()
                    .write_all(text.as_bytes())
                    .map_err(|e| e.to_string())?,
                Err(e) => {
                    eprintln!("{file}: {e}");
                    return Ok(ExitCode::from(101));
                }
            }
        }
        _ => unreachable!(),
    }
    Ok(ExitCode::SUCCESS)
}

fn main() -> ExitCode {
    cli().unwrap_or_else(|e| {
        eprintln!("{e}");
        ExitCode::FAILURE
    })
}
