// Print the latest morning report from the checkpointed shift state.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const state = JSON.parse(await readFile(path.join(ROOT, "runs", "state.json"), "utf8"));
const last = state.findings.at(-1);
console.log(`Shift started ${state.startedAt}, cycles done: ${state.cyclesDone}`);
console.log(last ? `\n${last.report}` : "\nNo cycles yet.");
