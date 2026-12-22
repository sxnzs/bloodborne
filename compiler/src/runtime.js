  "use strict";
  let output = "", outputBytes = 0, remaining = 1000000, depth = 0, name = "", line = 0;
  function trap(reason, detail = "") {
    throw new Error("blood trap: " + reason + " in " + name + " at line " + line + detail);
  }
  function tick(fn, at) {
    name = fn;
    line = at;
    if (--remaining < 0) trap("step_budget_exceeded");
  }
  function checked(x, low, high) {
    if (x < low || x > high) trap("integer_overflow");
    return x;
  }
  function divisor(x) {
    if (x === 0n) trap("division_by_zero");
    return x;
  }
  function shift(x, width) {
    if (x < 0n || x >= width) trap("shift_out_of_bounds");
    return x;
  }
  function bytes(s) {
    if (typeof s !== "string" || s.length > 1048576) trap("host_memory_limit");
    let encoded;
    try {
      encoded = encodeURIComponent(s);
    } catch {
      trap("utf8_boundary");
    }
    const buf = new Uint8Array(encoded.length);
    let n = 0;
    for (let i = 0; i < encoded.length; ++i) {
      if (encoded[i] === "%") {
        buf[n++] = parseInt(encoded.slice(i+1, i+3), 16);
        i += 2;
      } else {
        buf[n++] = encoded.charCodeAt(i);
      }
    }
    return {text:s, data:buf.subarray(0,n)};
  }
  function read(s, index, width) {
    const data = s.data;
    if (index < 0n || index + BigInt(width) > BigInt(data.length))
      trap("bounds_check", ": index " + index + " out of bounds for len " + data.length);
    const start = Number(index);
    return width === 1 ? BigInt(data[start]) : data.subarray(start, start + width);
  }
  function boundary(data, index) {
    return index === data.length || (data[index] & 0xc0) !== 0x80;
  }
  function decode(data, start, end) {
    let text = "", i = start;
    while (i < end) {
      const first = data[i++];
      let point;
      if (first < 0x80) point = first;
      else if (first < 0xe0) point = ((first & 0x1f) << 6) | (data[i++] & 0x3f);
      else if (first < 0xf0)
        point = ((first & 0x0f) << 12) | ((data[i++] & 0x3f) << 6) | (data[i++] & 0x3f);
      else
        point = ((first & 0x07) << 18) | ((data[i++] & 0x3f) << 12)
          | ((data[i++] & 0x3f) << 6) | (data[i++] & 0x3f);
      text += String.fromCodePoint(point);
    }
    return text;
  }
  function slice(s, start, end) {
    const data = s.data;
    if (start < 0n || end < start || end > BigInt(data.length))
      trap("bounds_check", ": slice " + start + ".." + end + " out of bounds for len " + data.length);
    const from = Number(start), to = Number(end);
    if (!boundary(data, from) || !boundary(data, to))
      trap("utf8_boundary", ": slice " + start + ".." + end + " splits a UTF-8 code point");
    return {text: decode(data, from, to), data: data.subarray(from, to)};
  }
  function utf8Length(s) {
    let n = 0;
    for (let i = 0; i < s.length; ++i) {
      const code = s.charCodeAt(i);
      if (code < 0x80) n += 1;
      else if (code < 0x800) n += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          n += 4;
          ++i;
        } else {
          n += 3;
        }
      } else n += 3;
    }
    return n;
  }
  function write(value, newline) {
    const text = value + (newline ? "\n" : "");
    const added = utf8Length(text);
    if (outputBytes + added > 65536) trap("host_memory_limit");
    output += text;
    outputBytes += added;
    return 0n;
  }
  function zeros(x, width) {
    if (!x) return width;
    let n = 0n;
    while (!(x & 1n)) {
      x >>= 1n;
      ++n;
    }
    return n;
  }
  function bitmask(lanes) {
    let bits = 0n;
    for (let i = 0; i < 32; ++i)
      if (lanes[i] & 128) bits |= 1n << BigInt(i);
    return bits;
  }
  const stdin = bytes(input ?? "");
