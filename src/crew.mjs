// Night crew for a solo maintainer's small repo.
//
// Two Omega agents share one shift:
//   Scout  - reads the target repo, finds docs drift, stale dependencies
//            and open SonarQube issues (from sonar-issues.json when present).
//   Scribe - turns Scout's findings into an honest morning report and a
//            small, safe fix list. Nothing is merged or pushed by the crew;
//            code changes are handed to Tirion and only land after the
//            SonarQube quality gate passes (see README).
//
// The shift is crash-safe: every cycle is checkpointed to runs/state.json
// before and after it runs, so killing the process mid-shift and starting
// it again resumes at the next unfinished cycle instead of repeating work.
// A timestamped log of every step lands in runs/shift.log.
import { appendFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgent, tool } from "@future-agi/omega-sdk";
import { createGeminiProvider } from "./gemini-provider.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TARGET = process.env.NIGHT_CREW_TARGET || path.join(ROOT, "target");
const RUNS = path.join(ROOT, "runs");
const STATE_FILE = path.join(RUNS, "state.json");
const LOG_FILE = path.join(RUNS, "shift.log");

const CYCLE_MS = Number(process.env.NIGHT_CREW_CYCLE_MS || 30 * 60 * 1000);
const SHIFT_MS = Number(process.env.NIGHT_CREW_SHIFT_MS || 6 * 60 * 60 * 1000);

export function stamp(date = new Date()) {
  return date.toISOString();
}

async function log(line) {
  const entry = `${stamp()} ${line}\n`;
  await mkdir(RUNS, { recursive: true });
  await appendFile(LOG_FILE, entry);
  process.stdout.write(entry);
}

export async function loadState() {
  if (!existsSync(STATE_FILE)) return { startedAt: stamp(), cyclesDone: 0, findings: [] };
  return JSON.parse(await readFile(STATE_FILE, "utf8"));
}

export async function saveState(state) {
  await mkdir(RUNS, { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2));
}

function safeJoin(base, rel) {
  const resolved = path.resolve(base, rel || ".");
  if (!resolved.startsWith(path.resolve(base))) throw new Error("path escapes target repo");
  return resolved;
}

const listFiles = tool({
  name: "list_files",
  description: "List files in the target repo (relative paths).",
  inputSchema: { dir: "string" },
  execute: async ({ dir }) => {
    const entries = await readdir(safeJoin(TARGET, dir), { recursive: true });
    return { files: entries.filter((e) => !e.includes("node_modules")).slice(0, 200) };
  },
});

const readTargetFile = tool({
  name: "read_file",
  description: "Read one text file from the target repo by relative path.",
  inputSchema: { file: "string" },
  execute: async ({ file }) => {
    const text = await readFile(safeJoin(TARGET, file), "utf8");
    return { file, text: text.slice(0, 6000) };
  },
});

const checkDeps = tool({
  name: "check_dependencies",
  description: "Compare target package.json dependencies with the latest npm versions.",
  inputSchema: {},
  execute: async () => {
    const pkg = JSON.parse(await readFile(path.join(TARGET, "package.json"), "utf8"));
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const rows = [];
    for (const [name, wanted] of Object.entries(deps)) {
      try {
        const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`);
        const latest = res.ok ? (await res.json()).version : "unknown";
        rows.push({ name, wanted, latest, stale: !String(wanted).includes(latest) });
      } catch {
        rows.push({ name, wanted, latest: "unreachable", stale: false });
      }
    }
    return { dependencies: rows };
  },
});

const sonarIssues = tool({
  name: "sonar_issues",
  description: "Open SonarQube issues exported to sonar-issues.json in the target repo, if present.",
  inputSchema: {},
  execute: async () => {
    const file = path.join(TARGET, "sonar-issues.json");
    if (!existsSync(file)) return { issues: [], note: "no sonar-issues.json export found" };
    const data = JSON.parse(await readFile(file, "utf8"));
    return { issues: (data.issues || data).slice(0, 50) };
  },
});

async function runCycle(provider, state) {
  const cycle = state.cyclesDone + 1;
  await log(`cycle ${cycle} start (checkpoint: ${state.cyclesDone} done)`);
  const scout = await runAgent(
    {
      name: "Scout",
      instructions:
        "You guard a small repo overnight for a solo maintainer. Use your tools to check: " +
        "(1) docs drift - README claims vs actual files/scripts, (2) stale dependencies, " +
        "(3) open SonarQube issues. Report only facts you verified with tools. " +
        "End with a short bullet list of findings, each tagged [docs] [deps] or [sonar], " +
        "or say 'no findings' if everything is clean.",
      model: provider.id,
      tools: [listFiles, readTargetFile, checkDeps, sonarIssues],
    },
    `Cycle ${cycle}. Inspect the target repo now. Previous findings: ${JSON.stringify(state.findings.slice(-5))}`,
    { providers: [provider], maxTurns: 12 },
  );
  await log(`cycle ${cycle} scout done tools=${scout.toolResults?.length ?? 0}: ${String(scout.content).slice(0, 200).replace(/\n/g, " ")}`);

  const scribe = await runAgent(
    {
      name: "Scribe",
      instructions:
        "You write the morning report for a solo maintainer. Be honest: what is fine, " +
        "what needs a human, what a small safe Tirion fix could handle. Never claim a fix " +
        "was merged; nothing merges before the SonarQube quality gate passes. Keep it under 150 words. "
        + "Use ONLY the findings given; if they are empty or unclear, say exactly that and invent nothing.",
      model: provider.id,
      tools: [],
    },
    `Scout findings this cycle:\n${scout.content}`,
    { providers: [provider] },
  );
  state.findings.push({ cycle, at: stamp(), scout: scout.content, report: scribe.content });
  state.cyclesDone = cycle;
  await saveState(state);
  await log(`cycle ${cycle} checkpoint saved`);
  return scribe.content;
}

async function main() {
  const once = process.argv.includes("--once");
  const provider = createGeminiProvider();
  const state = await loadState();
  await saveState(state);
  await log(`shift start/resume: startedAt=${state.startedAt} cyclesDone=${state.cyclesDone} target=${TARGET}`);
  const deadline = Date.parse(state.startedAt) + SHIFT_MS;
  for (;;) {
    const report = await runCycle(provider, state);
    await writeFile(path.join(RUNS, "morning-report.md"), `# Morning report\n\n${report}\n`);
    if (once || Date.now() >= deadline) break;
    const wait = Math.min(CYCLE_MS, Math.max(0, deadline - Date.now()));
    await log(`sleeping ${Math.round(wait / 1000)}s until next cycle`);
    await new Promise((r) => setTimeout(r, wait));
    if (Date.now() >= deadline) break;
  }
  await log(`shift end: cyclesDone=${state.cyclesDone}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(async (err) => {
    await log(`shift failed: ${err.message}`);
    process.exitCode = 1;
  });
}
