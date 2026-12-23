import assert from "node:assert/strict";
import test from "node:test";
import { parseReply, buildPrompt } from "../src/gemini-provider.mjs";

test("parseReply extracts tool calls from JSON protocol", () => {
  const reply = parseReply('{"content":"","toolCalls":[{"name":"list_files","arguments":{"dir":"."}}]}');
  assert.equal(reply.toolCalls.length, 1);
  assert.equal(reply.toolCalls[0].name, "list_files");
  assert.deepEqual(reply.toolCalls[0].arguments, { dir: "." });
});

test("parseReply falls back to plain text", () => {
  const reply = parseReply("all clean tonight");
  assert.equal(reply.content, "all clean tonight");
  assert.deepEqual(reply.toolCalls, []);
});

test("buildPrompt names the tools", () => {
  const prompt = buildPrompt({
    messages: [{ role: "user", content: "inspect" }],
    tools: [{ name: "check_dependencies", description: "deps" }],
  });
  assert.match(prompt, /check_dependencies/);
  assert.match(prompt, /inspect/);
});
