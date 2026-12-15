export default function createHost(tools, bytes, trap) {
  let calls = 0;
  function positiveInt(text, label) {
    if (!/^[1-9]\d*$/.test(text)) trap("invalid_tool_argument", ": " + label);
    const value = Number(text);
    if (!Number.isSafeInteger(value)) trap("invalid_tool_argument", ": " + label);
    return value;
  }
  return async function invoke(tool, values, piped) {
    if (++calls > 32) trap("host_step_limit");
    const args = values.map(value => value.text);
    if (tool === "read") {
      if (piped || args.length < 1 || args.length > 3 || !args[0]) {
        trap("invalid_tool_argument", ": read");
      }
      const request = {path: args[0]};
      if (args.length >= 2) request.offset = positiveInt(args[1], "offset");
      if (args.length === 3) request.limit = positiveInt(args[2], "limit");
      const result = await tools.read(request);
      if (typeof result !== "string") trap("tool_failed", ": read returned non-text content");
      return bytes(result);
    }
    const request = {args, timeout: 30};
    if (piped) request.stdin = args.shift();
    const result = await tools[tool](request);
    if (result.truncated) trap("truncated_tool_output", ": " + tool);
    if (tool === "bgrep" && result.exit_code === 1 && !result.output) return bytes("");
    if (result.exit_code !== 0) {
      trap("tool_failed", ": " + tool + " exited " + result.exit_code + ": " + result.output.slice(0, 512));
    }
    return bytes(result.output);
  };
}
