import assert from "node:assert/strict";
import { FallbackLedgerAnswerer, GeminiLedgerAnswerer, OpenRouterLedgerAnswerer } from "../../src/integrations/openrouter-query.js";
import { readConfig } from "../../src/load-config.js";

const config = readConfig();
const answerer = new FallbackLedgerAnswerer(
  new GeminiLedgerAnswerer(config.gemini, config.openRouter.queryPrompt),
  new OpenRouterLedgerAnswerer(config.openRouter),
);
const answer = await answerer.answer("What is the grand total amount? Reply with only the amount.", {
  rows: [["Receipt No", "Amount"], ["R-1", 500], ["R-2", 250]],
});
assert.match(answer, /750/);
console.log(`Live ledger query check passed: ${answer}`);
