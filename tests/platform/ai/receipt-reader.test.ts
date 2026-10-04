import assert from "node:assert/strict";
import test from "node:test";
import { OpenRouterReceiptReader } from "../../../src/platform/ai/receipt-reader";
import { FallbackReceiptReader, GeminiReceiptReader, ReceiptReaderUnavailableError } from "../../../src/platform/ai/gemini";
import type { ReceiptReader } from "../../../src/types/integrations";
import { jsonResponse, mockFetch } from "../../support/fakes";
import { testConfig } from "../../support/fixtures";

test("OCR returns partial data and converts failures into an empty draft input", async () => {
  let response = () => jsonResponse({ choices: [{ message: { content: "{\"amount\":\"₹951/-\",\"unknown\":\"x\"}" } }] });
  const reader = new OpenRouterReceiptReader(testConfig.openRouter, mockFetch(() => response()));
  assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", testConfig.defaults.receiptFields), { amount: 951 });
  response = () => new Response("bad gateway", { status: 502 });
  assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", testConfig.defaults.receiptFields), {});
  response = () => jsonResponse({ choices: [{ message: { content: "not-json" } }] });
  assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", testConfig.defaults.receiptFields), {});
});

test("OCR accepts nested labels and normalizes printed money notation", async () => {
  const http = mockFetch(() => jsonResponse({
    choices: [{ message: { content: "Result: ```json\n{\"values\":{\"Receipt No\":\"77\",\"Amount\":\"₹951/-\",\"Payment Mode\":\"Cash\"}}\n```" } }],
  }));
  const reader = new OpenRouterReceiptReader(testConfig.openRouter, http);
  assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", testConfig.defaults.receiptFields), {
    receiptNo: "77", amount: 951, paymentMode: "Cash",
  });
});

test("Gemini OCR parses configured fields from an image response", async () => {
  const http = mockFetch(() => jsonResponse({
    candidates: [{ content: { parts: [{ text: "{\"receiptNo\":\"77\",\"amount\":951,\"paymentMode\":\"Cash\"}" }] } }],
  }));
  const reader = new GeminiReceiptReader(testConfig.gemini, http);
  assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", testConfig.defaults.receiptFields), {
    receiptNo: "77", amount: 951, paymentMode: "Cash",
  });
});

test("OCR falls back only when the primary provider is unavailable", async () => {
  let fallbackCalls = 0;
  const partial: ReceiptReader = { read: async () => ({ receiptNo: "77" }) };
  const fallback: ReceiptReader = { read: async () => { fallbackCalls += 1; return { amount: 951 }; } };
  const fields = testConfig.defaults.receiptFields;
  assert.deepEqual(await new FallbackReceiptReader(partial, fallback).read(Buffer.from("image"), "image/jpeg", fields), { receiptNo: "77" });
  assert.equal(fallbackCalls, 0);
  const unavailable: ReceiptReader = { read: async () => { throw new ReceiptReaderUnavailableError("HTTP 429"); } };
  assert.deepEqual(await new FallbackReceiptReader(unavailable, fallback).read(Buffer.from("image"), "image/jpeg", fields), { amount: 951 });
  assert.equal(fallbackCalls, 1);
});
