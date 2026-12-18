"""Static candidate trap descriptors in the pinned ELF and Mach-O releases."""

from collections import Counter
import re
import struct

from probe import text_section


def elf_section(image: bytes, name: bytes) -> tuple[int, bytes]:
    if len(image) < 64 or image[:6] != b"\x7fELF\x02\x01":
        raise ValueError("expected little-endian ELF64 image")

    section_offset = struct.unpack_from("<Q", image, 40)[0]
    section_size, section_count, names_index = struct.unpack_from("<HHH", image, 58)
    if (
        section_size < 64
        or names_index >= section_count
        or section_offset + section_count * section_size > len(image)
    ):
        raise ValueError("invalid ELF section table")

    def entry(index):
        return struct.unpack_from(
            "<I12xQQQ", image, section_offset + index * section_size
        )

    _, _, offset, size = entry(names_index)
    if offset + size > len(image):
        raise ValueError("ELF section names exceed image")
    names = image[offset:offset + size]
    for i in range(section_count):
        label, address, offset, size = entry(i)
        if names.startswith(name + b"\0", label):
            if offset + size > len(image):
                raise ValueError("ELF section exceeds image")
            return address, image[offset:offset + size]
    raise ValueError(f"missing ELF section {name!r}")


def blame_table(image: bytes) -> dict[int, str]:
    if image.startswith(b"\x7fELF"):
        address, blame = elf_section(image, b".blood_blame")
    else:
        address, blame = text_section(image, b"__blood_blame")

    # The terminator of each string is also the boundary of the next.
    # Key by full record address so anonymous definitions stay distinct.
    if not blame.endswith(b"\0"):
        raise ValueError("unterminated blame table")
    records = {}
    for record in blame.removesuffix(b"\0").split(b"\0"):
        if not re.fullmatch(rb"[\w.]*#[0-9a-f]{12}", record):
            raise ValueError("invalid blame record")
        records[address] = record.decode("ascii")
        address += len(record) + 1
    return records


def scan(image: bytes, records: dict[int, str]) -> dict:
    if image.startswith(b"\x7fELF"):
        base, data = elf_section(image, b".rodata")
    else:
        base, data = text_section(image, b"__const")
    hits = []
    for offset in range(-base % 4, len(data) - 7, 4):
        relative, expression = struct.unpack_from("<ii", data, offset)
        pc = base + offset
        if (record := records.get(pc + relative)) is not None:
            hits.append((pc, record, expression))
    ids = Counter(expr for _, _, expr in hits)
    referenced = {record for _, record, _ in hits}
    return {
        "candidates": len(hits),
        "referenced_records": len(referenced),
        "sentinels": {str(value): ids[value] for value in (-1, -2)},
        "other_negative": [
            [hex(pc), record, expr] for pc, record, expr in hits if expr < -2
        ],
        "examples": {
            row: sorted(expr for _, record, expr in hits if record == row)
            for row in records.values()
            if row.startswith(("casket.check_roots#", "casket.plain#", "casket.render#", "thorn.check#"))
        },
    }
