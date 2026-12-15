export default function createHost(tools, bytes, trap) {
  let calls = 0;
  return async function invoke(tool, values, piped) {
    if (++calls > 32) trap("host_step_limit");
    const args = values.map(value => value.text);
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
