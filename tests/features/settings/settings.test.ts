import assert from "node:assert/strict";
import test from "node:test";
import { FieldSettings } from "../../../src/features/settings/field-settings";
import { GroupFieldResolver } from "../../../src/features/settings/group-fields";
import { FakeLedger, MemoryTempleRepository } from "../../support/fakes";
import { templeFixture, testConfig } from "../../support/fixtures";
import type { ReceiptFieldDefinition } from "../../../src/types/receipt";

test("schema editor supports type and order changes without Sheet state in Mongo", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const service = new FieldSettings(temples, new FakeLedger());
  await service.rename(source, "gotram", "Gothram");
  await service.changeType(source, "gotram", "date");
  await service.move(source, "gotram", -1);
  const changed = source.schema.fields.find((field) => field.key === "gotram")!;
  assert.equal(changed.type, "date");
  assert.equal("sheetColumn" in changed, false);
  assert.equal(changed.displayOrder, 2);
  await assert.rejects(service.toggleActive(source, "amount"), /must remain active/);
  await service.toggleRequired(source, "paymentMode");
  assert.equal(source.schema.fields.find((field) => field.key === "paymentMode")?.required, false);
});

test("configured fields restore missing defaults and append custom fields", async () => {
  const configured = testConfig.defaults.receiptFields;
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  source.schema.fields = source.schema.fields.filter((field) => field.key !== "duration" && field.key !== "reason");
  source.schema.fields.find((field) => field.key === "amount")!.displayOrder = 4;
  source.schema.fields.find((field) => field.key === "paymentMode")!.displayOrder = 5;
  await temples.create(source);
  const service = new FieldSettings(temples, new FakeLedger());
  await service.addMissingConfiguredFields(source, configured);
  assert.deepEqual(
    source.schema.fields.sort((a, b) => a.displayOrder - b.displayOrder).map(({ key }) => key),
    ["receiptNo", "date", "name", "gotram", "duration", "reason", "amount", "paymentMode"],
  );
  await service.addField(source, { label: "Reference", type: "text", required: false, ocrHint: "reference" });
  assert.equal(source.schema.fields.find((field) => field.label === "Reference")?.displayOrder, 8);
});

test("custom fields and choice options are unique and deletion removes state", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const resolver = new GroupFieldResolver(testConfig.defaults.receiptFields);
  const service = new FieldSettings(temples, new FakeLedger(), resolver);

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
  assert.equal(source.schema.fields.some((field) => field.key === referenceKey), false);
  await assert.rejects(service.deleteCustomField(source, "amount"), /Project fields cannot be deleted/);
});

test("required prompts persist without touching the Google Sheet", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const failingLedger = {
    synchronizeSchema: async () => { throw new Error("Requested entity was not found"); },
  } as never;
  const service = new FieldSettings(temples, failingLedger);

  await service.toggleRequired(source, "paymentMode");

  assert.equal((await temples.findById(source.id))?.schema.fields.find((field) => field.key === "paymentMode")?.required, false);
});

test("sample receipt fields contain the observed Telugu OCR anchors", () => {
  const hints = testConfig.defaults.receiptFields
    .map((field: ReceiptFieldDefinition) => field.ocrHint)
    .join(" ");
  assert.match(hints, /నెం\./);
  assert.match(hints, /తేది/);
  assert.match(hints, /గోత్రము/);
  assert.match(hints, /రూ\./);
});
