use crate::backend::{self, machine::Value};
use serde_json::json;
use std::cell::{Cell, OnceCell};
use std::io::{self, BufRead, Read, Write};

pub struct Host {
    replies: [OnceCell<String>; 32],
    count: Cell<usize>,
}

fn receive<T: serde::de::DeserializeOwned>() -> Result<T, &'static str> {
    let mut line = String::new();
    io::stdin()
        .lock()
        .take(524_288)
        .read_line(&mut line)
        .map_err(|_| "host_read_failed")?;
    if !line.ends_with('\n') {
        return Err("invalid_host_frame");
    }
    serde_json::from_str(&line).map_err(|_| "invalid_host_text")
}

fn send(frame: serde_json::Value) -> Result<(), &'static str> {
    let mut out = io::stdout().lock();
    writeln!(out, "{frame}")
        .and_then(|_| out.flush())
        .map_err(|_| "host_write_failed")
}

impl Host {
    pub fn call(
        &self,
        name: &str,
        piped: bool,
        values: &[Value<'_>],
    ) -> Result<&str, &'static str> {
        let index = self.count.get();
        let slot = self.replies.get(index).ok_or("host_step_limit")?;
        let mut remaining = 65_536usize;
        let mut args = Vec::new();
        for value in values {
            let Value::Text(text) = value else {
                return Err("invalid_tool_argument");
            };
            remaining = remaining
                .checked_sub(text.len())
                .ok_or("tool_arguments_too_large")?;
            args.push(*text);
        }
        send(json!({"tool":name,"piped":piped,"args":args}))?;
        let result: String = receive()?;
        if result.len() > 65_536 {
            return Err("tool_output_too_large");
        }
        self.count.set(index + 1);
        Ok(slot.get_or_init(|| result).as_str())
    }
}

pub fn serve() -> Result<(), String> {
    let (source, allow): (String, Vec<String>) = receive()?;
    if source.len() > 65_536 {
        return Err("source exceeds 64 KiB".into());
    }
    let program = bloodc::compile_pi(&source)?;
    let mut visited = vec![false; program.functions.len()];
    let mut pending = vec![program.main];
    while let Some(id) = pending.pop() {
        if std::mem::replace(&mut visited[id], true) {
            continue;
        }
        for (_, op) in &program.functions[id].code {
            match op {
                bloodc::ir::Op::Call(target) => pending.push(*target),
                bloodc::ir::Op::Tool { name, .. } if !allow.iter().any(|s| s == name) => {
                    return Err(format!("Blood capability denied: {name}"));
                }
                _ => {}
            }
        }
    }
    let host = Host {
        replies: Default::default(),
        count: Cell::new(0),
    };
    let output = backend::run_with_host(&program, "", Some(&host))?;
    send(json!({"output":output}))?;
    Ok(())
}
