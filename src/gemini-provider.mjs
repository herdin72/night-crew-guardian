// Omega model provider backed by Google Gemini.
//
// Two transports, same model:
//  1. GEMINI_API_KEY set  -> direct Gemini REST call (what a judge running
//     this repo would use; free-tier key from Google AI Studio is enough).
//  2. GEMINI_HELPER_CMD set -> a local helper command that prints the model
//     reply for a prompt argument. We use this on our own box because our
//     key lives in a secret vault that never exposes the raw value; the
//     helper carries the credential, this process never sees it.
//
// Tool use uses a small JSON protocol on top of plain text generation:
// the model is asked to answer with {"content": "...", "toolCalls": [...]}
// and we translate that into Omega's ModelResponse shape.
import { execFile } from "node:child_process";

export const MODEL_ID = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

function flattenMessages(messages) {
  return messages
    .map((m) => {
      const body = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
      return `[${m.role}] ${body}`;
    })
    .join("\n\n");
}

export function buildPrompt(request) {
  const tools = (request.tools || []).map((t) => ({
    name: t.name,
    description: t.description || "",
    parameters: t.parameters || t.inputSchema || {},
  }));
  return [
    "You are an agent in a small overnight crew. Follow the conversation below.",
    tools.length
      ? `You may call these tools: ${JSON.stringify(tools)}\n` +
        'Answer with ONE JSON object only, no markdown fences: {"content": "your text or empty", "toolCalls": [{"name": "tool_name", "arguments": {...}}]}. ' +
        "Call a tool when you need facts; when you have enough, return toolCalls: [] and put the final answer in content."
      : 'Answer with ONE JSON object only, no markdown fences: {"content": "your answer", "toolCalls": []}.',
    "--- conversation ---",
    flattenMessages(request.messages),
  ].join("\n\n");
}

export function parseReply(text) {
  let cleaned = String(text).trim();
  if (cleaned.startsWith("```")) {
    const firstNewline = cleaned.indexOf("\n");
    cleaned = firstNewline === -1 ? "" : cleaned.slice(firstNewline + 1);
    if (cleaned.endsWith("```")) cleaned = cleaned.slice(0, -3);
    cleaned = cleaned.trim();
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return { content: cleaned, toolCalls: [] };
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    const toolCalls = Array.isArray(parsed.toolCalls)
      ? parsed.toolCalls
          .filter((c) => c && typeof c.name === "string")
          .map((c, i) => ({
            id: `call_${Date.now()}_${i}`,
            name: c.name,
            arguments: c.arguments && typeof c.arguments === "object" ? c.arguments : {},
          }))
      : [];
    return { content: typeof parsed.content === "string" ? parsed.content : "", toolCalls };
  } catch {
    return { content: cleaned, toolCalls: [] };
  }
}

async function viaHelper(prompt, model = MODEL_ID) {
  const cmd = process.env.GEMINI_HELPER_CMD;
  const [bin, ...rest] = cmd.split(" ");
  const args = [...rest, model, prompt];
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      const lines = String(stdout).split("\n");
      const status = lines.shift();
      if (status.trim() !== "200") return reject(new Error(`gemini helper status ${status}: ${lines.join("\n").slice(0, 300)}`));
      resolve(lines.join("\n"));
    });
  });
}

async function viaApiKey(prompt, model = MODEL_ID) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    },
  );
  if (!res.ok) throw new Error(`gemini api ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
}

export function createGeminiProvider() {
  return {
    id: "gemini-night-crew",
    supports: ["text"],
    requestModel: MODEL_ID,
    billing: "free",
    async generate(request) {
      const prompt = buildPrompt(request);
      const models = [MODEL_ID, "gemini-3.1-flash-lite", "gemini-3.5-flash"];
      let lastErr;
      for (const model of models) {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const text = process.env.GEMINI_API_KEY
              ? await viaApiKey(prompt, model)
              : await viaHelper(prompt, model);
            if (process.env.NIGHT_CREW_DEBUG) console.error('RAW REPLY:', text.slice(0,500));
            return parseReply(text);
          } catch (err) {
            lastErr = err;
            if (!/503|429|UNAVAILABLE|RESOURCE_EXHAUSTED/.test(err.message)) throw err;
            await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
          }
        }
      }
      throw lastErr;
    },
  };
}
