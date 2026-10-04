import assert from "node:assert/strict";
import test from "node:test";
import { normalizeFieldValue } from "../../src/types/receipt-fields";
import type { ReceiptFieldDefinition } from "../../src/types/receipt";

const numberField: ReceiptFieldDefinition = {
  key: "amount",
  label: "Amount",
  type: "number",
  required: true,
  active: true,
  displayOrder: 0,
  ocrHint: "",
};

test("number fields accept positive, zero, and negative values", () => {
  assert.equal(normalizeFieldValue(numberField, "1,250.50"), 1250.5);
  assert.equal(normalizeFieldValue(numberField, "0"), 0);
  assert.equal(normalizeFieldValue(numberField, "-450.25"), -450.25);
});

test("OCR number normalization preserves an expense sign", () => {
  assert.equal(normalizeFieldValue(numberField, "-₹1,250.50", true), -1250.5);
  assert.equal(normalizeFieldValue(numberField, "not a number"), undefined);
});
