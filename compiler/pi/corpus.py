"""Compare pinned Blood sources with public releases and run scalar VM probes."""

import argparse
import ctypes
import ctypes.util
import hashlib
import io
import json
import re
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

from traps import blame_table, scan


REVISIONS = {
    "bpack": "a4d2b79290c24c6a9cd91a9be79a07276f36d039",
    "thorn": "4ae69b100bd3e979ff03b4ca74a9951a1684a3f8",
    "casket": "2dc1267975c26dcd78a2da62bdadfa6eb940063d",
}

# SHA256SUMS at each public release. Casket publishes single-file archives.
ASSETS = {
    "casket-0.1.0-linux-x64.tar.gz": "e516ec7fc9d4675de8ebc45266118bdedaaf3a9a6165f8f57dcf52bb4039727b",
    "casket-0.1.0-macos-arm64.tar.gz": "2cfd08071230621bafa378ed1acb76ba3ab447e278b018d27a03c17b3376507a",
    "thorn-linux-x64": "26512dfacda5c2e599989285d9108fd614627014bac298127fa5090dc86e5a07",
    "thorn-macos-arm64": "436f101eba0e8d90eb5f3ab7d713be9f3766c535707995ce04588bfee100d742",
}


def sources(root, project, revision=None):
    # Read committed blobs, independent of the active branch and working tree.
    archive = subprocess.check_output(
        ["git", "-C", root / project, "archive", revision or REVISIONS[project], "--", "*.blood"]
    )
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        return {
            item.name: tar.extractfile(item).read().decode()
            for item in tar
            if item.isfile()
        }


# These revisions put top-level declarations at column 1. Exclude methods
# nested inside services/layers; include dotted top-level receiver methods.
HEADER = re.compile(
    r"(?:(pub|priv) )?fn ([\w.]+)\(([^()]*)\)\s*"
    r"(?:->\s*([^{}]*?))?\s*"
    r"(?:needs\s*\{([^{}]*)\}\s*)?"
    r"(?:fails\s*\{([^{}]*)\}\s*)?\{"
)


def declarations(files):
    index = {}
    for path, text in files.items():
        if Path(path).name in ("workspace.blood", "package.blood"):
            continue
        declared = re.search(r"^namespace ([\w.]+)", text, re.M)
        # assembly/dns.blood omits the namespace. Infer it from its package.
        if declared:
            namespace = declared[1]
        else:
            manifest = files[str(Path(path).with_name("package.blood"))]
            namespace = re.search(r'name:\s*"([\w.]+)"', manifest)[1]
        for start in re.finditer(r"^(?:(?:pub|priv) )?fn ", text, re.M):
            line = text.count("\n", 0, start.start()) + 1
            match = HEADER.match(text, start.start())
            if not match:
                raise ValueError(f"unparsed header: {path}:{line}")
            visibility, name, params, result, needs, fails = match.groups()
            qualified = f"{namespace}.{name}"
            if qualified in index:
                raise ValueError(f"duplicate: {qualified}")
            index[qualified] = {
                "file": path,
                "line": line,
                "visibility": visibility,
                "inferred_namespace": declared is None,
                "params": params,
                "result": result,
                "needs": re.findall(r"[\w.]+", needs or ""),
                "fails": re.findall(r"[\w.]+", fails or ""),
            }
    return index


def function_span(path, text, info):
    """Extract a function using the pinned revisions' column-one closing braces."""
    lines = text.splitlines(keepends=True)
    start = info["line"] - 1
    header = HEADER.match(text, sum(map(len, lines[:start])))
    if not header:
        raise ValueError(f"unparsed header: {path}:{start + 1}")
    # HEADER ends at the body opener, after any needs/fails braces.
    opening = text.count("\n", 0, header.end())
    if re.search(r"}\s*(?://.*)?$", lines[opening]):
        return "".join(lines[start:opening + 1])
    for end in range(opening + 1, len(lines)):
        if lines[end].rstrip() == "}":
            return "".join(lines[start:end + 1])
        if HEADER.match(lines[end]):
            break
    raise ValueError(f"missing column-one function close: {path}:{start + 1}")


def verified_asset(directory, project, version, asset, digest, fetch):
    path = directory / asset
    if not path.exists() and fetch:
        url = f"https://github.com/anomalyco/{project}/releases/download/v{version}/{asset}"
        with urllib.request.urlopen(url, timeout=90) as response:
            data = response.read()
    else:
        data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"unexpected SHA-256: {path}")
    if not path.exists():
        directory.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as out:
            out.write(data)
    return data


def image_bytes(directory, asset, fetch):
    project = asset.split("-")[0]
    version = {"thorn": "0.3.7", "casket": "0.1.0"}[project]
    data = verified_asset(directory, project, version, asset, ASSETS[asset], fetch)
    if asset.endswith(".tar.gz"):
        with tarfile.open(fileobj=io.BytesIO(data)) as tar:
            return tar.extractfile("casket").read()
    return data


def verify_shards(rows):
    """Test LLD's non-tail-merged string placement, independently of ID generation."""
    library = ctypes.util.find_library("xxhash")
    if not library:
        raise RuntimeError("--verify-shards requires libxxhash with XXH3_64bits")
    xxh3 = ctypes.CDLL(library).XXH3_64bits
    xxh3.argtypes = [ctypes.c_char_p, ctypes.c_size_t]
    xxh3.restype = ctypes.c_uint64
    # LLD keeps bits 1..31 of the low word, then uses its top five bits.
    shards = [(xxh3(row.encode("ascii"), len(row)) >> 27) & 31 for row in rows]
    order = [(shard, row.split("#")[1]) for shard, row in zip(shards, rows)]
    if order != sorted(order):
        raise ValueError("ELF order differs from the (LLD shard, suffix) prediction")
    return {"shards": len(set(shards)), "records": len(rows)}


def compare(images, index):
    report = {"matched_source_names": sum(bool(f["records"]) for f in index.values())}
    for key, rows in images.items():
        ids = [row.split("#")[1] for row in rows]
        report[key] = {
            "records": len(rows),
            "distinct": len(set(rows)),
            "sorted_by_suffix": ids == sorted(ids),
            "ascending_runs": 1 + sum(a > b for a, b in zip(ids, ids[1:])),
            "anonymous": sum(row.startswith("#") for row in rows),
            "matched_source_names": sum(key in f["records"] for f in index.values()),
            "entry": [r for r in rows if r.startswith(("cli.main#", "thorn_cli.main#"))],
        }
    for project in ("casket", "thorn"):
        linux = set(images[f"{project}-linux-x64"])
        mac = set(images[f"{project}-macos-arm64"])
        shared = linux & mac
        report[project] = {
            "identical_across_targets": len(shared),
            "linux_only": len(linux - mac),
            "macos_only": len(mac - linux),
        }
    copies = [{r for r in rows if r.startswith("casket.")} for rows in images.values()]
    report["casket_in_all_four"] = sorted(set.intersection(*copies))
    common = set.intersection(*(set(rows) for rows in images.values()))
    report["std_in_all_four"] = sum(r.startswith("std.") for r in common)
    # Only compare the same target in both applications; count each name once.
    by_visibility = {}
    for name, fn in index.items():
        if not name.startswith("casket."):
            continue
        ids = fn["records"]
        pairs = [
            (ids.get(f"casket-{target}"), ids.get(f"thorn-{target}"))
            for target in ("linux-x64", "macos-arm64")
        ]
        paired = [(a, b) for a, b in pairs if a and b]
        if not paired:
            continue
        group = by_visibility.setdefault(fn["visibility"] or "unmarked", {
            "paired": 0, "different": {},
        })
        group["paired"] += 1
        if any(set(a) != set(b) for a, b in paired):
            group["different"][name] = ids
    report["casket_as_dependency"] = by_visibility
    return report


# Inclusive source lines and independently expected results. The wrapper is
# local. No source rewrites, dependency downloads or foreign calls.
CASES = {
    "bpack": (
        [
            ("apps/assembly/registry.blood", 88, 90),
            ("apps/assembly/reference.blood", 21, 48),
            ("apps/assembly/dockerfile.blood", 3, 6),
        ],
        [
            ("can_start(0, 0, 268435457)", "true"),
            ("can_start(5, 268435456, 0)", "true"),
            ("can_start(5, 268435456, 1)", "false"),
            ("can_start(6, 0, 0)", "false"),
            ('valid_tag("v1.2-beta_3")', "true"), ('valid_tag("-v1")', "false"),
            ('valid_tag("a/b")', "false"), ('valid_tag("")', "false"),
            ('registry("a-b.example:5000")', "true"), ('registry("host:")', "false"),
            ('registry("a..b")', "false"), ('registry("a:b:c")', "false"),
            ('registry("a:1x")', "false"), ('registry("-a")', "false"),
            ('literal("src/main")', "true"), ('literal("$$HOME")', "false"),
            (r'literal("a\\b")', "false"),
        ],
    ),
    "thorn": (
        [
            ("src/go.blood", 7, 17), ("src/model.blood", 52, 70),
            ("src/api.blood", 112, 120), ("src/upgrade.blood", 35, 42),
            ("src/gc.blood", 59, 59), ("src/catalog.blood", 3, 16),
            ("src/fs.blood", 33, 36), ("src/go.blood", 111, 122),
            ("src/link.blood", 69, 75), ("cli/render.blood", 164, 170),
        ],
        [
            ("hexval('g')", "0"), ('hexbyte("00aF", 1)', "175"),
            ('word("ok-2")', "true"), ('word("2bad")', "false"),
            ('word("aλ")', "false"), ('valid_hash("' + "af" * 32 + '")', "true"),
            ('valid_hash("' + "F" * 64 + '")', "false"),
            ('github_name("a.b_c", true)', "true"), ('github_name("a.b_c", false)', "false"),
            ('github_name(".a", true)', "false"), ('release_file("a-b_2.zip")', "true"),
            ('release_file("' + "a" * 129 + '")', "false"),
            ('record_id("' + "0" * 64 + '-tool")', "true"),
            ('record_id("' + "0" * 64 + '-1")', "false"),
            ('valid_version("v1.0+exp")', "true"), ('valid_version("v..1")', "false"),
            ('named("tool@v1.0")', "true"), ('named("tool@")', "false"),
            ('named("a@@b")', "false"), ('named("tool")', "true"),
            ('leaf("a/λ")', "λ"), ('leaf("a/")', ""), ('leaf("")', ""),
            ('valid_module("a.example/lib~2")', "true"), ('valid_module("a//b")', "false"),
            ('relative("a/λ")', "true"), ('relative("/a")', "false"),
            ('relative("a/")', "false"), ('relative("a/./b")', "false"),
            ('numeric("01.2.300")', "true"), ('numeric("1..2")', "false"),
            ('numeric(".2")', "false"), ('numeric("")', "false"),
        ],
    ),
    "casket": (
        [("lib/plan.blood", 7, 22)],
        [
            ('plain("λ")', "true"), (r'plain("a\0b")', "false"), ('plain("")', "true"),
            ('relative("a/b")', "true"), ('relative("a/../b")', "false"),
            ('relative("a/")', "false"), ('relative("a//b")', "false"),
            ('relative("/a")', "false"), (r'relative("a\0b")', "false"),
            ('absolute("/a/λ")', "true"), ('absolute("/")', "false"),
            ('absolute("/a/..")', "false"), ('absolute("/a/./b")', "false"),
            ('absolute("/a//b")', "false"), ('absolute("/a/...")', "true"),
        ],
    ),
}


def run_cases(compiler, files, project, cross_check):
    spans, cases = CASES[project]
    source = "".join(
        line for path, lo, hi in spans
        for line in files[path].splitlines(keepends=True)[lo - 1:hi]
    )
    source += "fn main() needs { Output } {\n"
    source += "".join(f"println({expr})\n" for expr, _ in cases) + "}\n"
    expected = "".join(value + "\n" for _, value in cases)

    def check(backend, result):
        if result != expected:
            raise ValueError(f"{project}/{backend}: expected {expected!r}, got {result!r}")

    check("vm", subprocess.check_output([compiler, "vm", "-"], input=source, text=True))
    if cross_check:
        with tempfile.TemporaryDirectory() as tmp:
            exe = Path(tmp) / "probe"
            subprocess.run([compiler, "build", "-", "-o", exe], input=source, check=True, text=True)
            check("native", subprocess.check_output([exe], text=True))
        js = subprocess.check_output([compiler, "emit-js", "-"], input=source, text=True)
        driver = f'const main = {js}; process.stdout.write(main(""));'
        check("js", subprocess.check_output(["node", "-"], input=driver, text=True))
    return len(cases)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("references", type=Path, help="parent of the three Git repositories")
    parser.add_argument("releases", type=Path, help="directory of pinned release assets")
    parser.add_argument("--fetch", action="store_true", help="download missing public assets")
    parser.add_argument("--verify-shards", action="store_true", help="check ELF order using libxxhash")
    parser.add_argument("--cross-check", action="store_true", help="also build and run local native and JS probes")
    parser.add_argument("--bloodc", type=Path, default=Path("target/release/bloodc"))
    parser.add_argument("--index", type=Path, help="write full source-to-release index")
    args = parser.parse_args()
    report = {"sources": {}, "backends": ["vm", "native", "js"] if args.cross_check else ["vm"]}
    index = {}
    for project, rev in REVISIONS.items():
        files = sources(args.references, project)
        functions = declarations(files)
        for name, info in functions.items():
            if name in index:
                raise ValueError(f"ambiguous symbol: {name}")
            index[name] = {"project": project, **info, "records": {}}
        report["sources"][project] = {
            "revision": rev,
            "files": len(files),
            "lines": sum(len(s.splitlines()) for s in files.values()),
            "top_level_functions": len(functions),
            "needs": sum(bool(f["needs"]) for f in functions.values()),
            "fails": sum(bool(f["fails"]) for f in functions.values()),
            "vm_functions": sum(
                lo <= f["line"] <= hi and f["file"] == path
                for path, lo, hi in CASES[project][0] for f in functions.values()
            ),
            "vm_cases": run_cases(args.bloodc, files, project, args.cross_check),
        }
    images = {}
    report["trap_descriptors"] = {}
    for asset in ASSETS:
        key = asset.replace("-0.1.0", "").removesuffix(".tar.gz")
        image = image_bytes(args.releases, asset, args.fetch)
        table = blame_table(image)
        images[key] = list(table.values())
        report["trap_descriptors"][key] = scan(image, table)
        for row in images[key]:
            name, suffix = row.split("#")
            if name in index:
                index[name]["records"].setdefault(key, []).append(suffix)
    report["releases"] = compare(images, index)
    if args.verify_shards:
        report["lld_order"] = {
            key: verify_shards(rows) for key, rows in images.items() if key.endswith("-linux-x64")
        }
    if args.index:
        args.index.write_text(json.dumps(index, indent=2, sort_keys=True) + "\n")
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
