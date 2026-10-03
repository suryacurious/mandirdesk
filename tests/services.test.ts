import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/load-config.js";
import { OpenRouterReceiptReader } from "../src/integrations/openrouter.js";
import { FallbackReceiptReader, GeminiReceiptReader, ReceiptReaderUnavailableError } from "../src/integrations/gemini.js";
import type { Ledger, Identifier, ReceiptReader } from "../src/services/contracts.js";
import { FixedClock } from "../src/services/clock.js";
import { DeliveryService, ReceiptService, SchemaService, StatusService, TempleService } from "../src/services/mandirdesk.js";
import { GroupFieldResolver } from "../src/services/group-fields.js";
import {
  MemoryConversationStateRepository,
  MemoryDraftRepository,
  MemoryReceiptRepository,
  MemoryReceiptViewRepository,
  MemoryRegistrationRepository,
  MemoryTempleRepository,
} from "../src/storage/memory.js";
import { activeFields, cloneSchema } from "../src/types/receipt-fields.js";
import type { Receipt, ReceiptFieldDefinition, Temple } from "../src/types/receipt.js";

const config = readConfig();

class SequenceIdentifier implements Identifier {
  private next = 0;
  short(): string { return `identifier${++this.next}`; }
}

class FakeLedger implements Ledger {
  createCount = 0;
  appendCount = 0;
  lastReceipt: Receipt | undefined;
  deliveredCount = 0;
  schemaSyncCount = 0;
  async createTempleLedger(): Promise<{ sheetId: string; driveFolderId: string }> { this.createCount += 1; return { sheetId: "sheet-1", driveFolderId: "folder-1" }; }
  async appendReceiptIfAbsent(_temple: Temple, receipt: Receipt): Promise<void> { this.appendCount += 1; this.lastReceipt = receipt; }
  async markDelivered(): Promise<void> { this.deliveredCount += 1; }
  async synchronizeSchema(): Promise<void> { this.schemaSyncCount += 1; }
  async snapshot() { return { rows: [["Amount"], [100]] }; }
}

const clock = () => new FixedClock("Asia/Kolkata", new Date("2026-09-20T04:30:00.000Z"));

function temple(): Temple {
  return {
    id: "temple01",
    groupChatId: "-1001",
    name: "Sri Temple",
    sheetId: "sheet-1",
    ownerEmail: "owner@example.com",
    schema: cloneSchema(config.defaults.receiptFields),
    createdAt: new Date("2026-09-20T04:30:00.000Z"),
  };
}

test("registration reservation prevents concurrent duplicate registration", async () => {
  const temples = new MemoryTempleRepository();
  const registrations = new MemoryRegistrationRepository();
  const service = new TempleService(config, temples, registrations, new FakeLedger(), new SequenceIdentifier(), clock());
  const results = await Promise.allSettled([
    service.register("-1001", "1", "Temple", "one@example.com"),
    service.register("-1001", "2", "Temple", "two@example.com"),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal((await temples.list()).length, 1);
});

test("Google reconnection reuses an existing ledger instead of creating another Sheet", async () => {
  const temples = new MemoryTempleRepository();
  const registrations = new MemoryRegistrationRepository();
  const ledger = new FakeLedger();
  const service = new TempleService(config, temples, registrations, ledger, new SequenceIdentifier(), clock());
  const existing = temple();
  existing.driveFolderId = "folder-existing";
  await temples.create(existing);

  const completed = await service.completeGoogleSetup(existing);
  assert.equal(ledger.createCount, 0);
  assert.equal(completed.sheetId, "sheet-1");
  assert.equal(completed.driveFolderId, "folder-existing");
});

test("draft replacement and schema snapshots persist without expiry", async () => {
  const drafts = new MemoryDraftRepository();
  const service = new ReceiptService(drafts, new MemoryReceiptRepository(), new FakeLedger(), new SequenceIdentifier(), clock());
  const source = temple();
  const first = await service.startDraft(source, "42", "Test User", { amount: 101, paymentMode: "Cash" });
  source.schema.fields[0]!.label = "Changed later";
  assert.notEqual(first.schema.fields[0]!.label, source.schema.fields[0]!.label);
  const second = await service.startDraft(source, "42", "Test User", { amount: 202, paymentMode: "UPI" });
  assert.equal(second.createdByName, "Test User");
  assert.equal(await drafts.find(first.id), undefined);
  assert.ok(await drafts.find(second.id));
  assert.equal("expiresAt" in second, false);
});

test("receipt drafts track every interactive review message without duplicates", async () => {
  const drafts = new MemoryDraftRepository();
  const service = new ReceiptService(drafts, new MemoryReceiptRepository(), new FakeLedger(), new SequenceIdentifier(), clock());
  const created = await service.startDraft(temple(), "42", "Test User", { amount: 100, paymentMode: "Cash" });
  await service.trackInteractiveMessage(created.id, 10);
  await service.trackInteractiveMessage(created.id, 10);
  await service.trackInteractiveMessage(created.id, 20);
  assert.deepEqual((await drafts.find(created.id))?.interactiveMessageIds, [10, 20]);
});

test("confirmation requires configured fields and is atomic", async () => {
  const drafts = new MemoryDraftRepository();
  const receipts = new MemoryReceiptRepository();
  const ledger = new FakeLedger();
  const service = new ReceiptService(drafts, receipts, ledger, new SequenceIdentifier(), clock());
  const source = temple();
  const incomplete = await service.startDraft(source, "42", "Test User", { amount: 100 });
  await assert.rejects(service.confirm(incomplete.id, source), /Payment Mode/);
  await service.setValue(incomplete.id, "paymentMode", "Cash");
  const results = await Promise.allSettled([service.confirm(incomplete.id, source), service.confirm(incomplete.id, source)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(ledger.appendCount, 1);
  assert.equal(ledger.lastReceipt?.createdByName, "Test User");
  assert.equal(await drafts.find(incomplete.id), undefined);
});

test("schema editor supports type and order changes without Sheet state in Mongo", async () => {
  const temples = new MemoryTempleRepository();
  const source = temple();
  await temples.create(source);
  const ledger = new FakeLedger();
  const service = new SchemaService(temples, ledger);
  const original = source.schema.fields.find((field) => field.key === "gotram")!;
  await service.rename(source, "gotram", "Gothram");
  await service.changeType(source, "gotram", "date");
  await service.move(source, "gotram", -1);
  const changed = source.schema.fields.find((field) => field.key === "gotram")!;
  assert.equal(changed.type, "date");
  assert.equal("sheetColumn" in changed, false);
  assert.equal(changed.displayOrder, 2);
  assert.equal(source.schema.fields.find((field) => field.key === "name")?.displayOrder, 3);
  await assert.rejects(service.toggleActive(source, "amount"), /must remain active/);
  await service.toggleRequired(source, "paymentMode");
  assert.equal(source.schema.fields.find((field) => field.key === "paymentMode")?.required, false);
});

test("configured receipt fields drive optional prompts without storing Sheet columns", async () => {
  const configured = config.defaults.receiptFields;
  const duration = configured.find((field) => field.key === "duration");
  const reason = configured.find((field) => field.key === "reason");
  assert.deepEqual(duration && { type: duration.type, required: duration.required }, {
    type: "text", required: false,
  });
  assert.deepEqual(reason && { type: reason.type, required: reason.required }, {
    type: "text", required: false,
  });

  const temples = new MemoryTempleRepository();
  const source = temple();
  source.schema.fields = source.schema.fields.filter((field) => field.key !== "duration" && field.key !== "reason");
  source.schema.fields.find((field) => field.key === "amount")!.displayOrder = 4;
  source.schema.fields.find((field) => field.key === "paymentMode")!.displayOrder = 5;
  await temples.create(source);
  const service = new SchemaService(temples, new FakeLedger(), [config.google.metadataColumns.addedBy]);
  await service.addMissingConfiguredFields(source, configured);
  assert.deepEqual(
    source.schema.fields.sort((a, b) => a.displayOrder - b.displayOrder).map(({ key }) => key),
    ["receiptNo", "date", "name", "gotram", "duration", "reason", "amount", "paymentMode"],
  );
  await service.addField(source, { label: "Reference", type: "text", required: false, ocrHint: "reference" });
  assert.equal(source.schema.fields.find((field) => field.label === "Reference")?.displayOrder, 8);
});

test("group fields drive ordering, required overrides, choices, and draft snapshots", async () => {
  const source = temple();
  const resolver = new GroupFieldResolver(config.defaults.receiptFields);
  const amount = source.schema.fields.find((field) => field.key === "amount")!;
  const mode = source.schema.fields.find((field) => field.key === "paymentMode")!;
  const gotram = source.schema.fields.find((field) => field.key === "gotram")!;
  source.schema.fields.forEach((field) => { field.displayOrder += 2; });
  amount.required = false;
  gotram.active = false;
  amount.displayOrder = 1;
  mode.choices = ["Cash", "UPI", "Cheque"];
  mode.displayOrder = 0;

  assert.deepEqual(resolver.active(source).slice(0, 2).map((field) => field.key), ["paymentMode", "amount"]);
  assert.equal(resolver.active(source).find((field) => field.key === "amount")?.required, false);
  assert.deepEqual(resolver.active(source).find((field) => field.key === "paymentMode")?.choices, ["Cash", "UPI", "Cheque"]);
  assert.equal(resolver.active(source).some((field) => field.key === "gotram"), false);
  assert.equal(resolver.all(source).find((field) => field.key === "gotram")?.active, false);

  const drafts = new MemoryDraftRepository();
  const service = new ReceiptService(drafts, new MemoryReceiptRepository(), new FakeLedger(), new SequenceIdentifier(), clock(), resolver);
  const draft = await service.startDraft(source, "42", "Test User");
  assert.deepEqual(activeFields(draft.schema).slice(0, 2).map((field) => field.key), ["paymentMode", "amount"]);
});

test("custom fields and choice options are unique and deletion removes DB state", async () => {
  const temples = new MemoryTempleRepository();
  const source = temple();
  await temples.create(source);
  const resolver = new GroupFieldResolver(config.defaults.receiptFields);
  const service = new SchemaService(temples, new FakeLedger(), [config.google.metadataColumns.addedBy], resolver);

  await service.addField(source, {
    label: "Reference", type: "choice", required: false, ocrHint: "reference", choices: ["Online", "Offline"],
  });
  await assert.rejects(service.addField(source, {
    label: " reference ", type: "text", required: false, ocrHint: "duplicate",
  }), /already exists/);
  const referenceKey = source.schema.fields.find((field) => field.label === "Reference")!.key;
  await assert.rejects(service.changeChoices(source, referenceKey, ["Online", "online"]), /must be unique/);
  await service.changeChoices(source, referenceKey, ["Cash", "Cheque"]);
  assert.deepEqual(resolver.all(source).find((field) => field.key === referenceKey)?.choices, ["Cash", "Cheque"]);

  await service.deleteCustomField(source, referenceKey);
  assert.equal(resolver.all(source).some((field) => field.key === referenceKey), false);
  assert.equal(source.schema.fields.some((field) => field.key === referenceKey), false);
  await service.addField(source, { label: "Collector", type: "text", required: false, ocrHint: "collector" });
  assert.ok(source.schema.fields.some((field) => field.label === "Collector"));
  await assert.rejects(service.deleteCustomField(source, "amount"), /Project fields cannot be deleted/);
});

test("every QR view is recorded and delivery is marked once", async () => {
  const temples = new MemoryTempleRepository();
  const receipts = new MemoryReceiptRepository();
  const views = new MemoryReceiptViewRepository();
  const ledger = new FakeLedger();
  const source = temple();
  await temples.create(source);
  const receipt: Receipt = {
    code: "receipt01", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId,
    schema: source.schema, data: { values: { amount: 10, paymentMode: "Cash" } },
    createdByUserId: "1", createdAt: clock().now(),
  };
  await receipts.createIfAbsent(receipt);
  const service = new DeliveryService(temples, receipts, views, ledger, clock());
  await service.deliver(source.id, receipt.code, "chat-a");
  await service.deliver(source.id, receipt.code, "chat-a");
  await service.deliver(source.id, receipt.code, "chat-b");
  assert.equal(views.items.length, 3);
  assert.equal(ledger.deliveredCount, 1);
});

test("IST status uses the injected clock", async () => {
  const receipts = new MemoryReceiptRepository();
  const source = temple();
  const rows: Receipt[] = [
    { code: "a", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 50, paymentMode: "Cash" } }, createdByUserId: "1", createdAt: new Date("2026-09-19T18:30:00.000Z") },
    { code: "b", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 70, paymentMode: "UPI" } }, createdByUserId: "1", createdAt: new Date("2026-09-20T18:29:59.000Z") },
    { code: "c", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 999, paymentMode: "Cash" } }, createdByUserId: "1", createdAt: new Date("2026-09-20T18:30:00.000Z") },
  ];
  for (const row of rows) await receipts.createIfAbsent(row);
  assert.deepEqual(await new StatusService(receipts, clock()).today(source.id), { totalCash: 50, totalUpi: 70, grandTotal: 120 });
});

test("status reports seven IST days and selects one day's payment split", async () => {
  const receipts = new MemoryReceiptRepository();
  const source = temple();
  const rows: Receipt[] = [
    { code: "a", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 100, paymentMode: "Cash" } }, createdByUserId: "1", createdAt: new Date("2026-09-18T18:30:00.000Z") },
    { code: "b", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId, schema: source.schema, data: { values: { amount: 250, paymentMode: "UPI" } }, createdByUserId: "1", createdAt: new Date("2026-09-20T10:00:00.000Z") },
  ];
  for (const row of rows) await receipts.createIfAbsent(row);
  const report = await new StatusService(receipts, clock()).report(source.id, "2026-09-19");
  assert.equal(report.days.length, 7);
  assert.equal(report.days[0]?.date, "2026-09-14");
  assert.equal(report.days[6]?.date, "2026-09-20");
  assert.deepEqual(report.selected.totals, { totalCash: 100, totalUpi: 0, grandTotal: 100 });
  assert.deepEqual(report.periodTotal, { totalCash: 100, totalUpi: 250, grandTotal: 350 });
  assert.deepEqual(report.allTimeTotal, { totalCash: 100, totalUpi: 250, grandTotal: 350 });
});

test("conversation checkpoints have no automatic expiry", async () => {
  const states = new MemoryConversationStateRepository();
  await states.write("-1001:42", { step: "amount" });
  assert.deepEqual(await states.read("-1001:42"), { step: "amount" });
  await states.delete("-1001:42");
  assert.equal(await states.read("-1001:42"), undefined);
});

test("OCR returns partial data and converts failures into an empty draft input", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "{\"amount\":\"₹951/-\",\"unknown\":\"x\"}" } }] }), { status: 200 });
    const reader = new OpenRouterReceiptReader(config.openRouter);
    assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", config.defaults.receiptFields), { amount: 951 });
    globalThis.fetch = async () => new Response("bad gateway", { status: 502 });
    assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", config.defaults.receiptFields), {});
    globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "not-json" } }] }), { status: 200 });
    assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", config.defaults.receiptFields), {});
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OCR accepts nested labels and normalizes printed money notation", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({
      choices: [{ message: { content: "Result: ```json\n{\"values\":{\"Receipt No\":\"77\",\"Amount\":\"₹951/-\",\"Payment Mode\":\"Cash\"}}\n```" } }],
    }), { status: 200 });
    const reader = new OpenRouterReceiptReader(config.openRouter);
    assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", config.defaults.receiptFields), {
      receiptNo: "77", amount: 951, paymentMode: "Cash",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Gemini OCR parses configured fields from an image response", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "{\"receiptNo\":\"77\",\"amount\":951,\"paymentMode\":\"Cash\"}" }] } }],
    }), { status: 200 });
    const reader = new GeminiReceiptReader(config.gemini);
    assert.deepEqual(await reader.read(Buffer.from("image"), "image/jpeg", config.defaults.receiptFields), {
      receiptNo: "77", amount: 951, paymentMode: "Cash",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OCR falls back only when the primary provider is unavailable", async () => {
  let fallbackCalls = 0;
  const partial: ReceiptReader = { read: async () => ({ receiptNo: "77" }) };
  const fallback: ReceiptReader = { read: async () => { fallbackCalls += 1; return { amount: 951 }; } };
  const fields = config.defaults.receiptFields;
  assert.deepEqual(await new FallbackReceiptReader(partial, fallback).read(Buffer.from("image"), "image/jpeg", fields), { receiptNo: "77" });
  assert.equal(fallbackCalls, 0);
  const unavailable: ReceiptReader = { read: async () => { throw new ReceiptReaderUnavailableError("HTTP 429"); } };
  assert.deepEqual(await new FallbackReceiptReader(unavailable, fallback).read(Buffer.from("image"), "image/jpeg", fields), { amount: 951 });
  assert.equal(fallbackCalls, 1);
});

test("sample receipt fields contain the observed Telugu anchors", () => {
  const hints = config.defaults.receiptFields.map((field: ReceiptFieldDefinition) => field.ocrHint).join(" ");
  assert.match(hints, /నెం\./);
  assert.match(hints, /తేది/);
  assert.match(hints, /గోత్రము/);
  assert.match(hints, /రూ\./);
});
