use crate::{backend, compile};
use std::io::{self, Write};
use std::process::ExitCode;

fn size(data: &mut &str, limit: usize) -> Result<usize, String> {
    let (digits, rest) = data.split_once(':').ok_or("missing frame size")?;
    if digits.len() > 5 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err("invalid frame size".into());
    }
    let n = digits.parse::<usize>().map_err(|_| "invalid frame size")?;
    if n > limit {
        return Err(format!("frame exceeds {limit}"));
    }
    *data = rest;
    Ok(n)
}

fn take<'a>(data: &mut &'a str, n: usize) -> Result<&'a str, String> {
    let (value, rest) = data
        .split_at_checked(n)
        .ok_or("truncated or invalid UTF-8 frame")?;
    *data = rest;
    Ok(value)
}

// Byte lengths, not delimiters, separate arbitrary UTF-8 payloads (including NUL).
pub fn run(mut data: &str) -> Result<ExitCode, String> {
    let source_len = size(&mut data, 32768)?;
    let count = size(&mut data, 16)?;
    if count == 0 {
        return Err("expected at least one input".into());
    }
    let source = take(&mut data, source_len)?;
    let mut remaining = 32768;
    let mut inputs = Vec::with_capacity(count);
    for _ in 0..count {
        let n = size(&mut data, remaining)?;
        inputs.push(take(&mut data, n)?);
        remaining -= n;
    }
    if !data.is_empty() {
        return Err("trailing frame data".into());
    }
    let program = compile(source)?;
    let mut reply = Vec::new();
    let mut budget = 65536;
    for (index, input) in inputs.into_iter().enumerate() {
        match backend::run(&program, input) {
            Ok(out) if out.len() <= budget => {
                budget -= out.len();
                write!(reply, "{}:{out}", out.len()).unwrap();
            }
            result => {
                let error = result
                    .err()
                    .unwrap_or_else(|| "batch output exceeds 65536 bytes".into());
                eprintln!("input[{index}]: {error}");
                return Ok(ExitCode::from(101));
            }
        }
    }
    io::stdout().write_all(&reply).map_err(|e| e.to_string())?;
    Ok(ExitCode::SUCCESS)
}
