"""Report the Blood runtime surface in the five macOS arm64 releases."""

import hashlib
import json
import re
import struct
from pathlib import Path

TOOLS = ("bgrep", "bfd", "bdu", "bjq", "bawk")


def text_section(image: bytes, name: bytes) -> tuple[int, bytes]:
    magic, cpu, _, _, count, size = struct.unpack_from("<6I", image)
    if (magic, cpu) != (0xFEEDFACF, 0x0100000C) or size > len(image) - 32:
        raise ValueError("expected an arm64 Mach-O executable")
    pos = 32
    for _ in range(count):
        kind, length = struct.unpack_from("<II", image, pos)
        if length < 8 or pos + length > 32 + size:
            raise ValueError("malformed load command")
        if kind == 0x19 and image[pos + 8 : pos + 24].rstrip(b"\0") == b"__TEXT":
            (nsects,) = struct.unpack_from("<I", image, pos + 64)
            if 72 + nsects * 80 > length:
                raise ValueError("malformed section table")
            for i in range(nsects):
                entry = pos + 72 + 80 * i
                label, _, address, extent, offset = struct.unpack_from(
                    "<16s16sQQI", image, entry
                )
                if label.rstrip(b"\0") == name:
                    if offset + extent > len(image):
                        raise ValueError("truncated section")
                    return address, image[offset : offset + extent]
        pos += length
    raise ValueError(f"missing section {name!r}")


def section(image: bytes, name: bytes) -> bytes:
    return text_section(image, name)[1]


def main() -> None:
    report = {}
    shared_names = []
    shared_strings = []
    for tool in TOOLS:
        image = (Path.home() / ".local/bin" / tool).read_bytes()
        table = section(image, b"__blood_blame")
        records = table.removesuffix(b"\0").split(b"\0")
        if not table.endswith(b"\0") or not all(
            re.fullmatch(rb"[\w.]*#[0-9a-f]{12}", record) for record in records
        ):
            raise ValueError(f"unrecognized blame record in {tool}")
        names = {record.decode("ascii") for record in records}
        ids = [record.rsplit(b"#", 1)[1] for record in records]
        shared_names.append({name for name in names if name.startswith("std.")})
        shared_strings.append(set(section(image, b"__cstring").split(b"\0")))
        report[tool] = {
            "sha256": hashlib.sha256(image).hexdigest(),
            "records": len(records),
            "anonymous": sum(r.startswith(b"#") for r in records),
            "sorted_by_suffix": ids == sorted(ids),
            "entry": sorted(n for n in names if n.startswith(tool + ".main#")),
        }
    common = set.intersection(*shared_strings)
    print(
        json.dumps(
            {
                "tools": report,
                "stable_std_records": sorted(set.intersection(*shared_names)),
                "shared_diagnostics": sorted(
                    s.decode()
                    for s in common
                    if s.startswith(b"blood trap:")
                    or re.fullmatch(
                        rb"[a-z_]+_(overflow|by_zero|bounds|check|violation|failed|exceeded|limit)",
                        s,
                    )
                ),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
