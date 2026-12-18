"""Compare Thorn's Linux x64 definition IDs against three pinned source trees."""

import argparse
import json
import subprocess
from pathlib import Path

import corpus
from traps import blame_table, scan


VERSIONS = {
    "0.3.5": {
        "thorn": "c08e8192f52e3c37e5d70d38a95b1987d6185007",
        "binary": "8a505c6e9cc01babea579aa4cfca25b4cd816ebeef31a6ea25ceef0d8e201aa6",
        "build": "9ab14f7365156214e4ff2bec0016083d474eeb5d5bcf0ddf54c469c8604cdc5f",
        "sums": "92d9e4364e1001b9bd487fdc486dc7c55b9ca459ebd3d827cb7e7b1bcfb6cd74",
    },
    "0.3.6": {
        "thorn": "b3973814bbecf56a440e52d6e5deda0333c90c5c",
        "binary": "bdb1d2c23e713707b97b310e6cdd84ff8455d5ce4fe452d5a616233d65e6ab45",
        "build": "078b905eb5f24fb62864e5b6a4f239583600ff3c15cd9c302389f7e6b2097597",
        "sums": "c1ac6e339d100ad537fe77cc9f0f5b906b5d59b64dc10d706b3b457f9c067b22",
    },
    "0.3.7": {
        "thorn": corpus.REVISIONS["thorn"],
        "binary": corpus.ASSETS["thorn-linux-x64"],
        "build": "a1ece2b45f333fc79885e87eeebf7ebb9df8b7c1f4c5fa81768c6de2532cf7ef",
        "sums": "ed224ec5f163cea7aa67c08c4df3e319b60cc196e99c6c7c7b4523ebef24b290",
    },
}


def release(directory, version, pin, fetch):
    if version != "0.3.7":
        directory = directory / f"v{version}"

    def read(asset, key):
        return corpus.verified_asset(directory, "thorn", version, asset, pin[key], fetch)

    sums = read("SHA256SUMS", "sums").decode().splitlines()
    checksums = {name: digest for digest, name in (line.split() for line in sums)}
    if (checksums["thorn-linux-x64"] != pin["binary"]
            or checksums["thorn-linux-x64.build"] != pin["build"]):
        raise ValueError(f"{version}: unexpected checksums")
    build = read("thorn-linux-x64.build", "build").decode().splitlines()
    metadata = dict(line.split(" ", 1) for line in build)
    if metadata["sha256"] != pin["binary"] or metadata["thorn"] != pin["thorn"]:
        raise ValueError(f"{version}: .build does not match release")
    image = read("thorn-linux-x64", "binary")
    table = blame_table(image)
    sites = scan(image, table)["examples"]
    ids = {}
    for row in table.values():
        name, suffix = row.split("#")
        if name:
            ids.setdefault(name, set()).add(suffix)
    return {
        **metadata, "records": len(table), "distinct_names": len(ids),
        "check_sites": {row: values for row, values in sites.items() if row.startswith("thorn.check#")},
    }, ids


def compare(snapshots):
    """Compare only names present in source and metadata at all three revisions."""
    groups = {}
    changes = {}
    private_casket = {}
    for name in sorted(set.intersection(*(set(s) for s in snapshots))):
        variants = [snapshot[name] for snapshot in snapshots]
        files, functions, ids, visibility = zip(*variants)
        if len(set(functions)) > 1:
            group = "edited_function"
        elif len(set(files)) > 1:
            group = "other_edit_in_file"
        else:
            group = "unchanged_file"
        counts = groups.setdefault(group, {"paired": 0, "changed_ids": 0})
        counts["paired"] += 1
        changed = any(values != ids[0] for values in ids)
        if changed:
            counts["changed_ids"] += 1
        if changed or group == "edited_function":
            changes[name] = {"source": group, "ids": [sorted(values) for values in ids]}
        if name.startswith("casket.") and visibility[0] == "priv":
            private_casket[name] = [sorted(values) for values in ids]
    return {"groups": groups, "examples": changes, "private_casket": private_casket}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("references", type=Path)
    parser.add_argument("releases", type=Path)
    parser.add_argument("--fetch", action="store_true", help="download missing public assets")
    args = parser.parse_args()
    casket = corpus.sources(args.references, "casket")
    lib = {path: text for path, text in casket.items() if path.startswith("lib/")}
    releases = {}
    snapshots = []
    for version, pin in VERSIONS.items():
        revision = pin["thorn"]
        build = subprocess.check_output(
            ["git", "-C", args.references / "thorn", "show", f"{revision}:build.sh"], text=True
        )
        if f"checkout casket {corpus.REVISIONS['casket']} ../casket lib " not in build:
            raise ValueError(f"{version}: unexpected Casket dependency")
        releases[version], ids = release(args.releases, version, pin, args.fetch)
        files = {**corpus.sources(args.references, "thorn", revision), **lib}
        snapshot = {}
        for name, info in corpus.declarations(files).items():
            if name in ids:
                path = info["file"]
                body = corpus.function_span(path, files[path], info)
                snapshot[name] = ((path, files[path]), body, ids[name], info["visibility"])
        snapshots.append(snapshot)
    print(json.dumps({"releases": releases, **compare(snapshots)}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
