// Offline framing for bloodc's native output. Only turn.blood can be linked here.
use std::io::{self, Read, Write};
use std::time::{Duration, Instant};

mod policy {
    include!(env!("TURN_POLICY"));
}
pub use policy::ir;

fn decide(input: &str) -> Result<String, &'static str> {
    let mut machine = policy::machine::Machine {
        input,
        output: String::new(),
        steps: 1_000_000,
        at: ("main", 0),
    };
    policy::f0(&mut machine, vec![], 0)?;
    Ok(machine.output)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = std::env::args().nth(1);
    let mut elapsed = Duration::ZERO;
    let mut stdin = io::stdin().lock();
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    let mut header = [0u8; 5];
    let mut frame = [0u8; 35];
    let mut count = 0u32;
    stdout.write_all(b"T1 ready\n")?;
    stdout.flush()?;
    while stdin.read(&mut header[..1])? != 0 {
        stdin.read_exact(&mut header[1..])?;
        count += 1;
        if header[..4] != count.to_be_bytes() || !(4..=35).contains(&header[4]) {
            return Err("invalid request header".into());
        }
        let payload = &mut frame[..usize::from(header[4])];
        stdin.read_exact(payload)?;
        let input = std::str::from_utf8(payload)?;
        let answer = match mode.as_deref() {
            None => decide(input)?,
            Some("--echo") => format!("{input}\n"),
            Some("--profile") => {
                let start = Instant::now();
                let answer = decide(input)?;
                elapsed += start.elapsed();
                answer
            }
            _ => return Err("unknown mode".into()),
        };
        header[4] = answer.len().try_into()?;
        stdout.write_all(&header)?;
        stdout.write_all(answer.as_bytes())?;
        stdout.flush()?;
    }
    writeln!(stdout, "T1 done {count}")?;
    stdout.flush()?;
    if mode.as_deref() == Some("--profile") {
        eprintln!("{}", elapsed.as_nanos());
    }
    Ok(())
}
