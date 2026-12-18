"""Offline checks of source extraction and self-relative trap records."""

import struct
import unittest
from unittest.mock import patch

import corpus
import traps
from coverage_probe import INTERPOLATION


class SourceTests(unittest.TestCase):
    def test_effect_braces_and_multiline_parameters(self):
        first = """priv fn f(
    x: str
) -> str needs { Fs } fails { Problem } {
    if x == "}" { return x }
    "fallback"
}
"""
        second = "pub fn g() -> str { f(\"{\") }\n"
        text = "namespace sample\n" + first + second
        index = corpus.declarations({"a.blood": text})
        self.assertEqual(corpus.function_span("a.blood", text, index["sample.f"]), first)
        self.assertEqual(corpus.function_span("a.blood", text, index["sample.g"]), second)

    def test_escaped_dollars(self):
        self.assertIsNone(INTERPOLATION.search('"$$X"'))
        self.assertIsNotNone(INTERPOLATION.search('"$$$X"'))
        self.assertIsNotNone(INTERPOLATION.search('"${x}/"'))


class DescriptorTests(unittest.TestCase):
    def test_adjacent_records_and_signed_displacements(self):
        names = [b"a.b#123456789abc", b"#111111111111", b"#222222222222"]
        table = b"\0".join(names) + b"\0"
        base = 0x4000
        data = bytearray()
        for index, (name, expr) in enumerate(zip(names, (37, -1, 91))):
            data.extend(struct.pack("<ii", 0x3000 + table.index(name) - (base + 8 * index), expr))
        # Points inside the first record, not to its start.
        data.extend(struct.pack("<ii", 0x3001 - (base + len(data)), 10))
        with patch("traps.text_section", side_effect=[(0x3000, table), (base, data)]):
            records = traps.blame_table(b"")
            result = traps.scan(b"", records)
        self.assertEqual(result["referenced_records"], 3)
        self.assertEqual(result["candidates"], 3)
        self.assertEqual(result["sentinels"], {"-1": 1, "-2": 0})


if __name__ == "__main__":
    unittest.main()
