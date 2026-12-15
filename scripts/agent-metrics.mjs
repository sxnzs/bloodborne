// Aggregate finalized Pi messages only. Never include prompts, tool arguments or results in reports.
export function metrics() {
	return {
		turns: 0, errors: 0, modelMs: 0, untimedTurns: 0, firstPrompt: null,
		input: 0, cacheRead: 0, cacheWrite: 0, output: 0, totalTokens: 0, estimatedUsd: 0,
		tools: Object.create(null),
	};
}

export function addUsage(stats, usage) {
	for (const field of ["input", "cacheRead", "cacheWrite", "output", "totalTokens"]) stats[field] += usage[field];
	stats.estimatedUsd += usage.cost.total;
}

export function record(stats, message) {
	if (message.role === "assistant") {
		stats.turns++;
		if (message.stopReason === "error" || message.stopReason === "aborted") stats.errors++;
		if (message.durationMs === undefined) stats.untimedTurns++;
		else stats.modelMs += message.durationMs;
		if (message.usage) {
			const { input, cacheRead, cacheWrite } = message.usage;
			stats.firstPrompt ??= input + cacheRead + cacheWrite;
		}
	} else if (message.role === "toolResult") {
		const tool = stats.tools[message.toolName] ??= { calls: 0, errors: 0, ms: 0, untimed: 0, bytes: 0 };
		tool.calls++;
		if (message.isError) tool.errors++;
		if (message.durationMs === undefined) tool.untimed++;
		else tool.ms += message.durationMs;
		for (const part of message.content) if (part.type === "text") tool.bytes += Buffer.byteLength(part.text);
	}
	if (message.usage) addUsage(stats, message.usage);
}

function median(values) {
	if (!values.length) return null;
	values.sort((a, b) => a - b);
	const mid = Math.floor(values.length / 2);
	return (values[mid] + values[values.length - 1 - mid]) / 2;
}

// Failed attempts consume time and tokens too. Never divide by attempts when reporting cost per solve.
export function summarize(rows) {
	const solved = rows.filter((r) => r.passed).length;
	const sum = (field) => rows.reduce((n, r) => n + r[field], 0);
	const result = { attempts: rows.length, solved };
	for (const field of ["wallMs", "turns", "firstPrompt", "modelMs"]) {
		result[`median_${field}`] = median(rows.map((r) => r[field]));
	}
	for (const field of ["input", "cacheRead", "cacheWrite", "output", "totalTokens", "estimatedUsd"]) {
		result[field] = sum(field);
	}
	result.tokensPerSolve = solved ? result.totalTokens / solved : null;
	result.estimatedUsdPerSolve = solved ? result.estimatedUsd / solved : null;
	return result;
}
