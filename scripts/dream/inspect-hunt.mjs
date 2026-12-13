// Explicit CLI smoke-test extension. Never issue a model request.
export default function inspectHunt(pi) {
	pi.on("session_start", (_event, ctx) => {
		const scripting = pi.getAllTools().map((tool) => tool.name).filter((name) => ["hunt", "codemode", "blood"].includes(name));
		process.stderr.write(`HUNT_SMOKE ${JSON.stringify({ scripting, active: pi.getActiveTools() })}\n`);
		ctx.shutdown();
	});
}
