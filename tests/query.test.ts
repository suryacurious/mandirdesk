import assert from "node:assert/strict";
import test from "node:test";
import {
  FallbackLedgerAnswerer, GeminiLedgerAnswerer, OpenRouterLedgerAnswerer,
} from "../src/integrations/openrouter-query.js";
import { readConfig } from "../src/load-config.js";

test("ledger queries are single stateless requests with a no-follow-up system prompt", async () => {
  const originalFetch = globalThis.fetch;
  let request: Record<string, any> | undefined;
  try {
    globalThis.fetch = async (_input, init) => {
      request = JSON.parse(String(init?.body)) as Record<string, any>;
      return new Response(JSON.stringify({ choices: [{ message: { content: "The total is ₹750." } }] }), { status: 200 });
    };
    const answerer = new OpenRouterLedgerAnswerer(readConfig().openRouter);
    const answer = await answerer.answer("What is the total?", { rows: [["Amount"], [500], [250]] });
    assert.equal(answer, "The total is ₹750.");
    const messages = request?.messages as Array<{ role: string; content: string }>;
    assert.equal(messages.length, 2);
    assert.equal(messages[0]?.role, "system");
    assert.match(messages[0]?.content ?? "", /never ask a follow-up question/i);
    assert.match(messages[0]?.content ?? "", /Telegram-supported HTML/i);
    assert.equal(messages[1]?.role, "user");
    assert.match(messages[1]?.content ?? "", /What is the total\?/);
    assert.match(messages[1]?.content ?? "", /\[\[\"Amount\"\],\[500\],\[250\]\]/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Gemini ledger queries are stateless and preserve the no-follow-up prompt", async () => {
  const originalFetch = globalThis.fetch;
  let request: Record<string, any> | undefined;
  try {
    globalThis.fetch = async (_input, init) => {
      request = JSON.parse(String(init?.body)) as Record<string, any>;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Cash is ₹500." }] } }] }), { status: 200 });
    };
    const config = readConfig();
    const answerer = new GeminiLedgerAnswerer(
      { ...config.gemini, apiKey: "test-key" },
      config.openRouter.queryPrompt,
    );
    assert.equal(await answerer.answer("Cash total?", { rows: [["Mode", "Amount"], ["Cash", 500]] }), "Cash is ₹500.");
    assert.match(request?.systemInstruction?.parts?.[0]?.text ?? "", /never ask a follow-up question/i);
    assert.equal(request?.contents?.length, 1);
    assert.match(request?.contents?.[0]?.parts?.[0]?.text ?? "", /Cash total\?/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ledger query falls back when the primary provider is throttled", async () => {
  const calls: string[] = [];
  const answerer = new FallbackLedgerAnswerer(
    { answer: async () => { calls.push("primary"); throw new Error("HTTP 429"); } },
    { answer: async () => { calls.push("fallback"); return "Fallback answer"; } },
  );
  assert.equal(await answerer.answer("Total?", { rows: [] }), "Fallback answer");
  assert.deepEqual(calls, ["primary", "fallback"]);
});
