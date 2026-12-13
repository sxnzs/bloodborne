"""Offline host for two trusted Blood programs. Query source is always stdin data."""

import json
import os
import subprocess
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
BLOOD = ROOT / "packages/agent/blood"
COMPILER = ROOT / "compiler/target/release/bloodc"
BIN = Path(os.environ.get("BLOODBORNE_BIN_DIR", Path.home() / ".local/bin"))
if not BIN.is_absolute():
    raise ValueError("BLOODBORNE_BIN_DIR must be absolute")
QUERY = (BLOOD / "count-exports.blood").read_text()


def run(binary, *args, data="", reject=False):
    proc = subprocess.run(
        [binary, *args],
        check=False,
        input=data.encode(),
        capture_output=True,
        timeout=5,
        env={},
    )
    if reject:
        assert proc.returncode == 101 and not proc.stdout, (data, proc)
        return
    if binary == BIN / "bgrep" and proc.returncode == 1:
        assert not proc.stdout
        return ""
    assert not proc.returncode, proc.stderr.decode()
    assert len(proc.stdout) <= 65536
    return proc.stdout.decode()


def execute(schedule, plan, snapshot):
    trace = ""
    value = ""
    frames = []
    replies = []
    while True:
        request = run(schedule, data=f"fixture.ts\ngc\n32\n{trace}\n{plan}")
        op, _, extra = request.removesuffix("\n").partition("\n")
        if op in ("N", "P"):
            if extra:
                assert extra.startswith("L")
                value = extra[1:]
            answer = value + ("\n" if op == "N" else "")
            assert len(answer.encode()) <= 65536
            return answer, frames, replies
        assert len(trace) < 32 and not extra
        if op.startswith("S"):
            assert not trace and plan.startswith("D1\nfixture.ts\n")
            args = ["-n", "--", op[1:]]
            value = run(BIN / "bgrep", *args, data=snapshot)
            frames.append(
                {"tool": "bgrep", "piped": False, "args": [*args, "fixture.ts"]}
            )
        else:
            assert trace and (op.startswith("F") or op == "C")
            name, args = (
                ("bawk", ["END {print NR}"]) if op == "C" else ("bgrep", ["--", op[1:]])
            )
            assert sum(len(arg.encode()) for arg in [value, *args]) <= 65536
            frames.append({"tool": name, "piped": True, "args": [value, *args]})
            value = run(BIN / name, *args, data=value)
        replies.append(value)
        trace += "1" if value else "0"


def compare(lower, schedule):
    cases = [
        ("".join(f"export const x{i} = 'λ';\n" for i in range(n)), f"{n}\n")
        for n in (0, 1, 8, 64)
    ]
    filtered = QUERY.replace(
        "if hits.", 'let ok = matches(hits, "λ")\n    if ok.'
    ).replace("fields(hits", "fields(ok")
    tests = [
        (source, text, expected)
        for source in (QUERY, filtered)
        for text, expected in cases
    ]
    tests.extend(
        [
            (filtered, "export a\n", "0\n"),
            (
                QUERY.replace("fields(hits,", 'fields(matches(hits, "λ"),'),
                "export λ\nexport a\n",
                "1\n",
            ),
            (
                QUERY.replace(
                    'println("0")',
                    'print(fields(matches(hits, "x"), "END {print NR}"))',
                ),
                "",
                "0\n",
            ),
            (
                'fn main() needs { Tools, Output } { print(fields(matches(search("a", "fixture.ts"), "b"), "END {print NR}")) }',
                "ab\nac\n",
                "1\n",
            ),
            (QUERY.replace('println("0")', 'print("λ")'), "x\n", "λ"),
            (
                QUERY.replace('println("0")', 'print(fields(hits, "END {print NR}"))'),
                "x\n",
                "0\n",
            ),
            (QUERY.replace('println("0")', 'println("")'), "x\n", "\n"),
            (
                QUERY.replace('print(fields(hits, "END {print NR}"))', "println(hits)"),
                "export x\n",
                "1:export x\n\n",
            ),
            (
                'fn main() needs { Tools, Output } { let a = search("a", "fixture.ts"); print(a) }',
                "a\n",
                "1:a\n",
            ),
            (
                'fn main() needs { Tools, Output } { print(search("a", "fixture.ts")) }',
                "a\nb\n",
                "1:a\n",
            ),
            (
                'fn main() needs { Tools, Output } { print(fields(search("a", "fixture.ts"), "END {print NR}")) }',
                "a\nb\n",
                "1\n",
            ),
            (
                'fn main() needs { Tools, Output } { print(matches(search("a", "fixture.ts"), "b")) }',
                "ab\nac\n",
                "1:ab\n",
            ),
            (
                'fn main() needs { Tools, Output } { let x = fields(matches(search("a", "fixture.ts"), "b"), "END {print NR}")\nprint(x) }',
                "ab\nac\n",
                "1\n",
            ),
            (
                'fn main() needs { Tools, Output } { let x = matches(search("a", "fixture.ts"), "b")\nprint(fields(x, "END {print NR}")) }',
                "ab\nac\n",
                "1\n",
            ),
        ]
    )
    samples = []
    calls = 0
    for source, text, expected in tests:
        start = perf_counter()
        plan = run(lower, data=source)
        answer, frames, replies = execute(schedule, plan, text)
        samples.append(1000 * (perf_counter() - start))
        assert answer == expected, (source, answer, expected)
        inputs = [[source, ["bgrep", "bawk"]], *replies]
        wire = "".join(json.dumps(item) + "\n" for item in inputs)
        result = run(COMPILER, "pi-vm", "-", data=wire)
        assert [json.loads(row) for row in result.splitlines()] == [
            *frames,
            {"output": expected},
        ]
        calls += len(frames)
    print(
        f"PASS {len(tests)} answers, {calls} logical tool requests matched pi-vm with recorded replies"
    )
    print(
        f"Native median {median(samples):.2f} ms/query including process launches, mixed fixtures"
    )


def controls(lower, schedule):
    rejected_sources = 0
    for old, new in [
        ("Tools, ", ""),
        ("fixture.ts", "../file"),
        ("fixture.ts", "-"),
        ("END {print NR}", "other"),
        ("hits.len()", "unknown.len()"),
        ('println("0")', 'print(disk("."))'),
        ("if hits", 'let hits = matches(hits, "x"); if hits'),
        ("if hits", 'let extra = search("a", "fixture.ts")\n    if hits'),
        ("==", "= ="),
        ("^export ", "x" * 4097),
        ("fn main", "fn other"),
        ("^export ", "a\\nb"),
        ("^export ", "\x00"),
        ('print(fields(hits, "END {print NR}"))', 'print(matches(disk(hits), "x"))'),
        (
            'print(fields(hits, "END {print NR}"))',
            'print(fields(search("x", "fixture.ts"), "END {print NR}"))',
        ),
    ]:
        run(lower, data=QUERY.replace(old, new), reject=True)
        rejected_sources += 1
    for source in [
        'fn main() needs { Tools, Output } { print("no search") }',
        (
            'fn main() needs { Tools, Output } {\nlet a = search("a", "fixture.ts")\n'
            'let b = matches(a, "b")\nprint(matches(a, "c"))\n}'
        ),
        QUERY + " " * 65536,
    ]:
        run(lower, data=source, reject=True)
        rejected_sources += 1
    plan = run(lower, data=QUERY)
    assert plan == "D1\nfixture.ts\nS^export \nB\nL0\nN\nE\nC\nP\n"
    prefix = "fixture.ts\ngc\n2\n"
    assert run(schedule, data=prefix + "0\n" + plan) == "N\nL0\n"
    assert run(schedule, data=prefix + "1\n" + plan) == "C\n"
    assert run(schedule, data=prefix + "11\n" + plan) == "P\n"
    chain = ['let v0 = search("a", "fixture.ts")']
    chain.extend(f'let v{i} = matches(v{i - 1}, "a")' for i in range(1, 32))
    body = "\n".join(chain)
    full = run(
        lower, data=f"fn main() needs {{ Tools, Output }} {{\n{body}\nprint(v31)\n}}"
    )
    at_limit = "fixture.ts\ng\n32\n" + "1" * 32 + "\n"
    assert run(schedule, data=at_limit + full) == "P\n"
    run(schedule, data=at_limit + full.replace("P\n", "Fa\nP\n"), reject=True)

    def branch(nlets):
        chain = ['let v0 = search("a", "fixture.ts")']
        chain.extend(f'let v{i} = matches(v{i - 1}, "a")' for i in range(1, nlets))
        last = f"v{nlets - 1}"
        chain.append(
            f'if {last}.len() == 0 {{ print(matches({last}, "x")) }} '
            f'else {{ print(matches({last}, "y")) }}'
        )
        return "fn main() needs { Tools, Output } {\n" + "\n".join(chain) + "\n}"

    branch_full = run(lower, data=branch(30))
    branch_prefix = "fixture.ts\ngc\n32\n"
    assert run(schedule, data=branch_prefix + "0" * 30 + "\n" + branch_full) == "Fx\n"
    assert run(schedule, data=branch_prefix + "0" * 30 + "1\n" + branch_full) == "P\n"
    run(lower, data=branch(31), reject=True)
    rejected_sources += 1
    print(
        f"PASS 32 calls accepted in chain and branches, 33rd refused; "
        f"{rejected_sources} rejected sources"
    )
    for frame in [
        "other\ngc\n2\n\n" + plan,
        "fixture.ts\ng\n2\n\n" + plan,
        "fixture.ts\ng\n2\n1\n" + plan,
        "fixture.ts\ngc\n1\n1\n" + plan,
        prefix + "00\n" + plan,
        prefix + "x\n" + plan,
        prefix + "\n" + plan.replace("C\n", "edit\n"),
        prefix + "\n" + plan.replace("L0\n", "C\n" * 32),
        prefix + "\n" + plan.replace("D1", "D2"),
        prefix + "\n" + plan + "P\n",
        prefix + "\n" + plan.replace("B\n", "Fx\n" * 31 + "B\n"),
    ]:
        run(schedule, data=frame, reject=True)
    print("PASS 11 rejected plans or host states, 3 trace transitions")


if not __debug__:
    raise RuntimeError("Verification requires Python assertions")

with TemporaryDirectory() as tmp:
    lower = Path(tmp) / "lower"
    schedule = Path(tmp) / "schedule"
    for target in (lower, schedule):
        subprocess.run(
            [COMPILER, "build", BLOOD / f"{target.name}.blood", "-o", target],
            check=True,
            timeout=60,
        )
    controls(lower, schedule)
    compare(lower, schedule)
