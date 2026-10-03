import assert from "node:assert/strict";
import test from "node:test";
import { GoogleLedger } from "../src/integrations/google-ledger.js";
import { readConfig } from "../src/load-config.js";
import { cloneSchema } from "../src/types/receipt-fields.js";
import type { Receipt, Temple } from "../src/types/receipt.js";

const config = readConfig();

test("Google ledger adds missing column metadata and follows it after columns move", async () => {
  const fields = cloneSchema(config.defaults.receiptFields).fields;
  const headers = Array.from<string>({ length: 16 }).fill("");
  headers[0] = config.google.metadataHeaders.code;
  headers[1] = config.google.metadataHeaders.loggedAt;
  headers[2] = config.google.metadataHeaders.delivered;
  headers[config.google.metadataColumns.addedBy] = config.google.metadataHeaders.addedBy;
  for (const field of fields) headers[field.sheetColumn] = field.label;

  const amount = fields.find((field) => field.key === "amount")!;
  const paymentMode = fields.find((field) => field.key === "paymentMode")!;
  [headers[amount.sheetColumn], headers[paymentMode.sheetColumn]] = [headers[paymentMode.sheetColumn]!, headers[amount.sheetColumn]!];

  const metadata: Array<{ developerMetadata: {
    metadataKey: string;
    metadataValue: string;
    location: { dimensionRange: { sheetId: number; dimension: string; startIndex: number; endIndex: number } };
  } }> = [];
  const appendedRows: Array<Array<string | number>> = [];
  const fakeSheets = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { sheetId: 0, title: config.google.tabs.receipts, gridProperties: { columnCount: 26 } } }] } }),
      // Google omits zero-valued sheetId fields from serialized responses.
      developerMetadata: { search: async () => ({ data: { matchedDeveloperMetadata: metadata.map(({ developerMetadata }) => ({
        developerMetadata: {
          ...developerMetadata,
          location: { dimensionRange: {
            ...developerMetadata.location.dimensionRange,
            sheetId: undefined,
          } },
        },
      })) } }) },
      batchUpdate: async ({ requestBody }: { requestBody: { requests: Array<Record<string, any>> } }) => {
        for (const request of requestBody.requests) {
          if (request.createDeveloperMetadata) metadata.push({ developerMetadata: request.createDeveloperMetadata.developerMetadata });
        }
        return { data: {} };
      },
      values: {
        get: async ({ range }: { range: string }) => range.endsWith("!1:1")
          ? { data: { values: [headers] } }
          : { data: { values: [[config.google.metadataHeaders.code]] } },
        batchUpdate: async () => ({ data: {} }),
        append: async ({ requestBody }: { requestBody: { values: Array<Array<string | number>> } }) => {
          appendedRows.push(requestBody.values[0]!);
          return { data: {} };
        },
      },
    },
  };

  const ledger = new GoogleLedger(config.google, config.app.timezone);
  Object.defineProperty(ledger, "sheets", { value: fakeSheets });
  const temple: Temple = {
    id: "temple", groupChatId: "group", name: "Temple", sheetId: "sheet", ownerEmail: "owner@example.com",
    schema: { version: 1, fields }, createdAt: new Date("2026-09-28T00:00:00.000Z"),
  };
  const receipt = (code: string, amountValue: number, mode: string): Receipt => ({
    code, templeId: temple.id, groupChatId: temple.groupChatId, sheetId: temple.sheetId,
    schema: temple.schema, data: { values: { amount: amountValue, paymentMode: mode } },
    createdByUserId: "user", createdAt: new Date("2026-09-28T00:00:00.000Z"),
  });

  await ledger.appendReceiptIfAbsent(temple, receipt("first", 500, "Cash"));
  assert.equal(metadata.length, fields.length + 4);
  assert.equal(appendedRows[0]?.[paymentMode.sheetColumn], 500);
  assert.equal(appendedRows[0]?.[amount.sheetColumn], "Cash");

  const amountMetadata = metadata.find(({ developerMetadata }) => developerMetadata.metadataValue === "field:amount")!.developerMetadata;
  const modeMetadata = metadata.find(({ developerMetadata }) => developerMetadata.metadataValue === "field:paymentMode")!.developerMetadata;
  [amountMetadata.location.dimensionRange.startIndex, modeMetadata.location.dimensionRange.startIndex] = [
    modeMetadata.location.dimensionRange.startIndex,
    amountMetadata.location.dimensionRange.startIndex,
  ];
  await ledger.appendReceiptIfAbsent(temple, receipt("second", 750, "UPI"));
  assert.equal(metadata.length, fields.length + 4);
  assert.equal(appendedRows[1]?.[amount.sheetColumn], 750);
  assert.equal(appendedRows[1]?.[paymentMode.sheetColumn], "UPI");
});
