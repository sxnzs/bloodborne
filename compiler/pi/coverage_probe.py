"""Measure standalone bloodc check coverage for pinned corpus functions."""

import argparse
import json
import re
import subprocess
from pathlib import Path

import corpus


INTERPOLATION = re.compile(r'(?<!\$)(?:\$\$)*\$[A-Za-z_{]')


def first_diagnostic(output):
    for line in output.splitlines():
        line = line.strip()
        if line:
            return re.sub(r"^-:\d+:\d+: ", "", line)
    return "compiler exited without a diagnostic"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("references", type=Path)
    parser.add_argument("--bloodc", type=Path, default=Path("target/release/bloodc"))
    args = parser.parse_args()
    successes = []
    blockers = {}
    count = 0
    for project in corpus.REVISIONS:
        files = corpus.sources(args.references, project)
        index = corpus.declarations(files)
        for name, info in index.items():
            count += 1
            body = corpus.function_span(info["file"], files[info["file"]], info)
            if name.rsplit(".", 1)[-1] != "main":
                body += "\nfn main() {}\n"
            result = subprocess.run(
                [str(args.bloodc), "check", "-"],
                input=body,
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            if result.returncode == 0 and not INTERPOLATION.search(body):
                successes.append(name)
            else:
                if result.returncode not in (0, 1):
                    raise RuntimeError(f"{name}: compiler exited {result.returncode}: {result.stderr}")
                diagnostic = (first_diagnostic(result.stderr or result.stdout)
                              if result.returncode else "unsupported interpolation")
                blockers[diagnostic] = blockers.get(diagnostic, 0) + 1
    print(json.dumps({
        "functions": count,
        "successes": sorted(successes),
        "success_count": len(successes),
        "blockers": dict(sorted(blockers.items())),
    }, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
