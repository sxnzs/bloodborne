// Node also passes --import to worker threads. Only the CLI host runs the agent loop.
import { isMainThread } from "node:worker_threads";
import { installTurnPolicy } from "../packages/agent/dist/turn-policy.js";
import { loadAgentPolicy } from "./dream/agent-policy.mjs";

if (isMainThread) installTurnPolicy(loadAgentPolicy());
