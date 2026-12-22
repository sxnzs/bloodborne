#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ty {
    U8,
    U32,
    U64,
    I32,
    I64,
    Bool,
    Str,
    Split,
    Unit,
    U8x32,
    Mask,
}

impl Ty {
    pub fn range(self) -> Option<(i128, i128)> {
        Some(match self {
            Self::U8 => (0, u8::MAX.into()),
            Self::U32 => (0, u32::MAX.into()),
            Self::U64 => (0, u64::MAX.into()),
            Self::I32 => (i32::MIN.into(), i32::MAX.into()),
            Self::I64 => (i64::MIN.into(), i64::MAX.into()),
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bin {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    And,
    Or,
    Xor,
    Shl,
    Shr,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Builtin {
    Input,
    Print(Ty),
    Println(Ty),
    Len,
    Index,
    Slice,
    Split,
    UnpackSplit,
    Cast(Ty),
    Zeros(Ty),
    Ones(Ty),
    Splat,
    Load32,
    Bitmask,
    Assert,
}

#[derive(Clone, Debug)]
pub enum Op {
    Num(i128),
    Str(String),
    Load(usize),
    Store(usize),
    Drop,
    Jump(usize),
    JumpFalse(usize),
    Call(usize),
    Tool {
        name: &'static str,
        piped: bool,
        argc: usize,
    },
    Builtin(Builtin),
    Binary(Bin, Ty),
    Ret,
}

pub struct Function {
    pub name: String,
    pub params: usize,
    pub locals: usize,
    pub local_types: Vec<Ty>,
    pub result: Ty,
    pub code: Vec<(usize, Op)>,
}

pub struct Program {
    pub functions: Vec<Function>,
    pub main: usize,
}
