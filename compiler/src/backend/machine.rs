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
    #[allow(dead_code)]
    pub fn string(self) -> Result<&'a str> {
        if let Text(s) = self {
            Ok(s)
        } else {
            Err("invalid_value")
        }
    }
    #[allow(dead_code)]
    pub fn lanes(self) -> Result<[u8; 32]> {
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
            Ones(ty) => {
                let n = s.pop().unwrap().number()?;
                let (lo, hi) = ty.range().unwrap();
                Num((n & (hi - lo)).count_ones().into())
            }
            Zeros(ty) => {
                let n = s.pop().unwrap().number()?;
                let (lo, hi) = ty.range().unwrap();
                Num(n.trailing_zeros().min((hi - lo).count_ones()).into())
            }
            Splat => Lanes([s.pop().unwrap().number()? as u8; 32]),
            Bitmask => Num(bitmask(s.pop().unwrap().lanes()?).into()),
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

#[allow(dead_code)]
#[inline(always)]
pub fn bitmask(v: [u8; 32]) -> u32 {
    #[inline(always)]
    fn pack8(s: &[u8]) -> u32 {
        let w = u64::from_le_bytes(s.try_into().unwrap());
        ((w & 0x8080_8080_8080_8080).wrapping_mul(0x0002_0408_1020_4081) >> 56) as u32
    }
    pack8(&v[0..8])
        | (pack8(&v[8..16]) << 8)
        | (pack8(&v[16..24]) << 16)
        | (pack8(&v[24..32]) << 24)
}

#[allow(dead_code)]
#[inline(always)]
pub fn eq32(a: [u8; 32], b: [u8; 32]) -> [u8; 32] {
    #[inline(always)]
    fn eq8(x: &[u8], y: &[u8]) -> [u8; 8] {
        let d =
            u64::from_le_bytes(x.try_into().unwrap()) ^ u64::from_le_bytes(y.try_into().unwrap());
        let hi = d.wrapping_sub(0x0101_0101_0101_0101) & !d & 0x8080_8080_8080_8080;
        let lo = hi.wrapping_sub(hi >> 7) & 0x7f7f_7f7f_7f7f_7f7f;
        (hi | lo).to_le_bytes()
    }
    let mut out = [0u8; 32];
    out[0..8].copy_from_slice(&eq8(&a[0..8], &b[0..8]));
    out[8..16].copy_from_slice(&eq8(&a[8..16], &b[8..16]));
    out[16..24].copy_from_slice(&eq8(&a[16..24], &b[16..24]));
    out[24..32].copy_from_slice(&eq8(&a[24..32], &b[24..32]));
    out
}

#[allow(dead_code)]
#[inline(always)]
pub fn and32(a: [u8; 32], b: [u8; 32]) -> [u8; 32] {
    let mut out = [0u8; 32];
    for c in 0..4 {
        let off = c * 8;
        let x = u64::from_le_bytes(a[off..off + 8].try_into().unwrap());
        let y = u64::from_le_bytes(b[off..off + 8].try_into().unwrap());
        out[off..off + 8].copy_from_slice(&(x & y).to_le_bytes());
    }
    out
}

#[allow(dead_code)]
#[inline(always)]
pub fn or32(a: [u8; 32], b: [u8; 32]) -> [u8; 32] {
    let mut out = [0u8; 32];
    for c in 0..4 {
        let off = c * 8;
        let x = u64::from_le_bytes(a[off..off + 8].try_into().unwrap());
        let y = u64::from_le_bytes(b[off..off + 8].try_into().unwrap());
        out[off..off + 8].copy_from_slice(&(x | y).to_le_bytes());
    }
    out
}

#[allow(dead_code)]
#[inline(always)]
pub fn index(text: &str, index: u64) -> Result<u8> {
    let i = usize::try_from(index).map_err(|_| "bounds_check")?;
    text.as_bytes().get(i).copied().ok_or("bounds_check")
}

#[allow(dead_code)]
#[inline(always)]
pub fn load32(text: &str, index: u64) -> Result<[u8; 32]> {
    let i = usize::try_from(index).map_err(|_| "bounds_check")?;
    let end = i.checked_add(32).ok_or("bounds_check")?;
    let chunk = text.as_bytes().get(i..end).ok_or("bounds_check")?;
    Ok(*chunk.first_chunk::<32>().unwrap())
}

#[allow(dead_code)]
#[inline(always)]
pub fn slice(text: &str, start: u64, end: u64) -> Result<&str> {
    let s = usize::try_from(start).map_err(|_| "bounds_check")?;
    let e = usize::try_from(end).map_err(|_| "bounds_check")?;
    if s > e || e > text.len() {
        return Err("bounds_check");
    }
    text.get(s..e).ok_or("utf8_boundary")
}

#[allow(dead_code)]
#[inline(always)]
pub fn write_str(out: &mut String, s: &str, nl: bool) -> Result<()> {
    out.push_str(s);
    if nl {
        out.push('\n');
    }
    if out.len() > 65536 {
        return Err("host_memory_limit");
    }
    Ok(())
}

#[allow(dead_code)]
#[inline(always)]
pub fn write_bool(out: &mut String, v: bool, nl: bool) -> Result<()> {
    write_str(out, if v { "true" } else { "false" }, nl)
}

#[allow(dead_code)]
#[inline(always)]
pub fn write_disp(out: &mut String, v: impl std::fmt::Display, nl: bool) -> Result<()> {
    let _ = write!(out, "{v}");
    if nl {
        out.push('\n');
    }
    if out.len() > 65536 {
        return Err("host_memory_limit");
    }
    Ok(())
}
