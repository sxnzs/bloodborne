use crate::ir::{Bin, Builtin, Ty};
use std::fmt::Write;

#[derive(Clone, Copy)]
pub enum Value<'a> {
    Num(i128),
    Text(&'a str),
    Parts(&'a str, &'a str),
    Lanes([u8; 32]),
}

type Result<T> = std::result::Result<T, &'static str>;
use Value::{Lanes, Num, Text};

impl<'a> Value<'a> {
    pub fn number(self) -> Result<i128> {
        if let Num(n) = self {
            Ok(n)
        } else {
            Err("invalid_value")
        }
    }
    fn string(self) -> Result<&'a str> {
        if let Text(s) = self {
            Ok(s)
        } else {
            Err("invalid_value")
        }
    }
    fn lanes(self) -> Result<[u8; 32]> {
        if let Lanes(v) = self {
            Ok(v)
        } else {
            Err("invalid_value")
        }
    }
}

fn checked(n: i128, ty: Ty) -> Result<Value<'static>> {
    let (lo, hi) = ty.range().ok_or("invalid_value")?;
    if (lo..=hi).contains(&n) {
        Ok(Num(n))
    } else {
        Err("integer_overflow")
    }
}

pub struct Machine<'a> {
    pub input: &'a str,
    pub output: String,
    pub steps: usize,
    pub at: (&'a str, usize),
}

impl<'a> Machine<'a> {
    pub fn tick(&mut self, name: &'a str, line: usize) -> Result<()> {
        self.at = (name, line);
        self.steps = self.steps.checked_sub(1).ok_or("step_budget_exceeded")?;
        Ok(())
    }
    pub fn builtin(&mut self, s: &mut Vec<Value<'a>>, op: Builtin) -> Result<()> {
        use Builtin::*;
        let v = match op {
            Input => Text(self.input),
            Print(ty) | Println(ty) => {
                let value = s.pop().ok_or("invalid_value")?;
                match ty {
                    Ty::Str => self.output.push_str(value.string()?),
                    Ty::Bool => self.output.push_str(if value.number()? != 0 {
                        "true"
                    } else {
                        "false"
                    }),
                    _ => write!(self.output, "{}", value.number()?).unwrap(),
                }
                if matches!(op, Println(_)) {
                    self.output.push('\n')
                }
                if self.output.len() > 65536 {
                    return Err("host_memory_limit");
                }
                Num(0)
            }
            Len => Num(s.pop().unwrap().string()?.len() as i128),
            Split => {
                let sep = s.pop().unwrap().string()?;
                if sep.is_empty() {
                    return Err("empty_separator");
                }
                Value::Parts(s.pop().unwrap().string()?, sep)
            }
            UnpackSplit => {
                let Value::Parts(text, sep) = s.pop().unwrap() else {
                    return Err("invalid_value");
                };
                s.push(Text(text));
                Text(sep)
            }
            Index | Load32 => {
                let i = usize::try_from(s.pop().unwrap().number()?).map_err(|_| "bounds_check")?;
                let tail = s
                    .pop()
                    .unwrap()
                    .string()?
                    .as_bytes()
                    .get(i..)
                    .ok_or("bounds_check")?;
                if matches!(op, Index) {
                    Num((*tail.first().ok_or("bounds_check")?).into())
                } else {
                    Lanes(*tail.first_chunk::<32>().ok_or("bounds_check")?)
                }
            }
            Slice => {
                let end =
                    usize::try_from(s.pop().unwrap().number()?).map_err(|_| "bounds_check")?;
                let start =
                    usize::try_from(s.pop().unwrap().number()?).map_err(|_| "bounds_check")?;
                let text = s.pop().unwrap().string()?;
                if start > end || end > text.len() {
                    return Err("bounds_check");
                }
                Text(text.get(start..end).ok_or("utf8_boundary")?)
            }
            Cast(ty) => checked(s.pop().unwrap().number()?, ty)?,
            Zeros(ty) => {
                let n = s.pop().unwrap().number()?;
                let (lo, hi) = ty.range().unwrap();
                Num(n.trailing_zeros().min((hi - lo).count_ones()).into())
            }
            Splat => Lanes([s.pop().unwrap().number()? as u8; 32]),
            Bitmask => Num(s
                .pop()
                .unwrap()
                .lanes()?
                .into_iter()
                .enumerate()
                .fold(0, |a, (i, n)| a | ((n as i128 >> 7) << i))),
            Assert => {
                if s.pop().unwrap().number()? == 0 {
                    return Err("assertion_failed");
                }
                Num(0)
            }
        };
        s.push(v);
        Ok(())
    }
}
pub fn binary(s: &mut Vec<Value<'_>>, op: Bin, ty: Ty) -> Result<()> {
    use Bin::*;
    let b = s.pop().unwrap();
    let a = s.pop().unwrap();
    let value = match ty {
        Ty::U8x32 | Ty::Mask => {
            let (x, y) = (a.lanes()?, b.lanes()?);
            Lanes(std::array::from_fn(|i| match op {
                Eq => {
                    if x[i] == y[i] {
                        255
                    } else {
                        0
                    }
                }
                And => x[i] & y[i],
                Or => x[i] | y[i],
                _ => unreachable!(),
            }))
        }
        Ty::Str => Num(i128::from((a.string()? == b.string()?) == (op == Eq))),
        _ => {
            let (x, y) = (a.number()?, b.number()?);
            match op {
                Eq => Num((x == y).into()),
                Ne => Num((x != y).into()),
                Lt => Num((x < y).into()),
                Le => Num((x <= y).into()),
                Gt => Num((x > y).into()),
                Ge => Num((x >= y).into()),
                Add => checked(x + y, ty)?,
                Sub => checked(x - y, ty)?,
                Mul => checked(x.checked_mul(y).ok_or("integer_overflow")?, ty)?,
                Div | Rem if y == 0 => return Err("division_by_zero"),
                Div => checked(x / y, ty)?,
                Rem => checked(x % y, ty)?,
                And => Num(x & y),
                Or => Num(x | y),
                Xor => Num(x ^ y),
                Shl | Shr => {
                    let (lo, hi) = ty.range().unwrap();
                    let width = (hi - lo).count_ones();
                    if y < 0 || y >= width.into() {
                        return Err("shift_out_of_bounds");
                    }
                    if op == Shr {
                        Num(x >> y)
                    } else {
                        let bits = (x << y) & (hi - lo);
                        Num(if bits > hi {
                            bits - (hi - lo) - 1
                        } else {
                            bits
                        })
                    }
                }
            }
        }
    };
    s.push(value);
    Ok(())
}
