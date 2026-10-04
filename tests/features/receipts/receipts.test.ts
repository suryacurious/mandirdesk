import assert from "node:assert/strict";
import test from "node:test";
import { ReceiptConfirmation } from "../../../src/features/receipts/receipt-confirmation";
import { ReceiptDelivery } from "../../../src/features/receipts/receipt-delivery";
import { ReceiptDrafts } from "../../../src/features/receipts/receipt-drafts";
import { GroupFieldResolver } from "../../../src/features/settings/group-fields";
import { activeFields } from "../../../src/types/receipt-fields";
import type { Receipt } from "../../../src/types/receipt";
import {
  FakeLedger, MemoryDraftRepository, MemoryReceiptRepository, MemoryReceiptViewRepository,
  MemoryTempleRepository, SequenceIdentifier,
} from "../../support/fakes";
import { fixedClock, templeFixture, testConfig } from "../../support/fixtures";

test("draft replacement and schema snapshots persist without expiry", async () => {
  const drafts = new MemoryDraftRepository();
  const service = new ReceiptDrafts(drafts, new SequenceIdentifier(), fixedClock());
  const source = templeFixture();
  const first = await service.start(source, "42", "Test User", { amount: 101, paymentMode: "Cash" });
  source.schema.fields[0]!.label = "Changed later";
  assert.notEqual(first.schema.fields[0]!.label, source.schema.fields[0]!.label);
  const second = await service.start(source, "42", "Test User", { amount: 202, paymentMode: "UPI" });
  assert.equal(second.createdByName, "Test User");
  assert.equal(await drafts.find(first.id), undefined);
  assert.ok(await drafts.find(second.id));
  assert.equal("expiresAt" in second, false);
});

test("receipt drafts track every interactive review message without duplicates", async () => {
  const drafts = new MemoryDraftRepository();
  const service = new ReceiptDrafts(drafts, new SequenceIdentifier(), fixedClock());
  const created = await service.start(templeFixture(), "42", "Test User", { amount: 100, paymentMode: "Cash" });
  await service.trackInteractiveMessage(created.id, 10);
  await service.trackInteractiveMessage(created.id, 10);
  await service.trackInteractiveMessage(created.id, 20);
  assert.deepEqual((await drafts.find(created.id))?.interactiveMessageIds, [10, 20]);
});

test("confirmation requires configured fields and is atomic", async () => {
  const drafts = new MemoryDraftRepository();
  const receipts = new MemoryReceiptRepository();
  const ledger = new FakeLedger();
  const draftWorkflow = new ReceiptDrafts(drafts, new SequenceIdentifier(), fixedClock());
  const confirmation = new ReceiptConfirmation(drafts, receipts, ledger, fixedClock());
  const source = templeFixture();
  const incomplete = await draftWorkflow.start(source, "42", "Test User", { amount: 100 });
  await assert.rejects(confirmation.confirm(incomplete.id, source), /Payment Mode/);
  await draftWorkflow.setValue(incomplete.id, "paymentMode", "Cash");
  const results = await Promise.allSettled([confirmation.confirm(incomplete.id, source), confirmation.confirm(incomplete.id, source)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(ledger.appendCount, 1);
  assert.equal(ledger.lastReceipt?.createdByName, "Test User");
  assert.equal(await drafts.find(incomplete.id), undefined);
});

test("group fields drive ordering, required overrides, choices, and draft snapshots", async () => {
  const source = templeFixture();
  const resolver = new GroupFieldResolver(testConfig.defaults.receiptFields);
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

  const drafts = new MemoryDraftRepository();
  const service = new ReceiptDrafts(drafts, new SequenceIdentifier(), fixedClock(), resolver);
  const draft = await service.start(source, "42", "Test User");
  assert.deepEqual(activeFields(draft.schema).slice(0, 2).map((field) => field.key), ["paymentMode", "amount"]);
});

test("every QR view is recorded and delivery is marked once", async () => {
  const temples = new MemoryTempleRepository();
  const receipts = new MemoryReceiptRepository();
  const views = new MemoryReceiptViewRepository();
  const ledger = new FakeLedger();
  const source = templeFixture();
  await temples.create(source);
  const receipt: Receipt = {
    code: "receipt01", templeId: source.id, groupChatId: source.groupChatId, sheetId: source.sheetId,
    schema: source.schema, data: { values: { amount: 10, paymentMode: "Cash" } },
    createdByUserId: "1", createdAt: fixedClock().now(),
  };
  await receipts.createIfAbsent(receipt);
  const service = new ReceiptDelivery(temples, receipts, views, ledger, fixedClock());
  await service.deliver(source.id, receipt.code, "chat-a");
  await service.deliver(source.id, receipt.code, "chat-a");
  await service.deliver(source.id, receipt.code, "chat-b");
  assert.equal(views.items.length, 3);
  assert.equal(ledger.deliveredCount, 1);
});
