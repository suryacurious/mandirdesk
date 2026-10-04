import assert from "node:assert/strict";
import test from "node:test";
import { StatusReport } from "../../../src/features/status/status-report";
import type { Receipt } from "../../../src/types/receipt";
import { MemoryReceiptRepository } from "../../support/fakes";
import { fixedClock, templeFixture } from "../../support/fixtures";

test("IST status uses the injected clock", async () => {
  const receipts = new MemoryReceiptRepository();
  const source = templeFixture();
  const rows: Receipt[] = [
    { code: "a", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 50, paymentMode: "Cash" } }, createdByUserId: "1", createdAt: new Date("2026-09-19T18:30:00.000Z") },
    { code: "b", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 70, paymentMode: "UPI" } }, createdByUserId: "1", createdAt: new Date("2026-09-20T18:29:59.000Z") },
    { code: "c", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 999, paymentMode: "Cash" } }, createdByUserId: "1", createdAt: new Date("2026-09-20T18:30:00.000Z") },
  ];
  for (const row of rows) await receipts.createIfAbsent(row);
  assert.deepEqual(await new StatusReport(receipts, fixedClock()).today(source.id), { totalCash: 50, totalUpi: 70, grandTotal: 120 });
});

test("status reports seven IST days and selects one day's payment split", async () => {
  const receipts = new MemoryReceiptRepository();
  const source = templeFixture();
  const rows: Receipt[] = [
    { code: "a", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 100, paymentMode: "Cash" } }, createdByUserId: "1", createdAt: new Date("2026-09-18T18:30:00.000Z") },
    { code: "b", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 250, paymentMode: "UPI" } }, createdByUserId: "1", createdAt: new Date("2026-09-20T10:00:00.000Z") },
  ];
  for (const row of rows) await receipts.createIfAbsent(row);
  const report = await new StatusReport(receipts, fixedClock()).build(source.id, "2026-09-19");
  assert.equal(report.days.length, 7);
  assert.equal(report.days[0]?.date, "2026-09-14");
  assert.equal(report.days[6]?.date, "2026-09-20");
  assert.deepEqual(report.selected.totals, { totalCash: 100, totalUpi: 0, grandTotal: 100 });
  assert.deepEqual(report.periodTotal, { totalCash: 100, totalUpi: 250, grandTotal: 350 });
  assert.deepEqual(report.allTimeTotal, { totalCash: 100, totalUpi: 250, grandTotal: 350 });
});
