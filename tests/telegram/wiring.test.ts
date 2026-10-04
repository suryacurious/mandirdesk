import assert from "node:assert/strict";
import test from "node:test";
import { receiptPayload } from "../../src/platform/qr";
import type { TelegramAction } from "../support/telegram-simulator";
import { TelegramSimulator } from "../support/telegram-simulator";

const sentText = (actions: TelegramAction[]): string[] => actions
  .filter((action) => action.method === "sendMessage" || action.method === "editMessageText")
  .map((action) => String(action.payload.text ?? ""));

const callbacks = (actions: TelegramAction[]): string[] => actions.flatMap((action) => {
  const keyboard = action.payload.reply_markup as { inline_keyboard?: Array<Array<{ callback_data?: string }>> } | undefined;
  return keyboard?.inline_keyboard?.flatMap((row) => row.map((button) => button.callback_data).filter((value): value is string => Boolean(value))) ?? [];
});

async function registeredSimulator(): Promise<TelegramSimulator> {
  const simulator = new TelegramSimulator();
  await simulator.sendText("/register");
  await simulator.sendText("Sri Local Temple");
  await simulator.sendText("admin@example.com");
  simulator.connectGoogle();
  return simulator;
}

test("real pipeline routes help through middleware and commands", async () => {
  const actions = await new TelegramSimulator().sendText("/help");
  assert.match(sentText(actions).join("\n"), /records temple receipts/);
});

test("registration conversation persists across replies and renders OAuth control", async () => {
  const simulator = new TelegramSimulator();
  assert.match(sentText(await simulator.sendText("/register")).join("\n"), /temple name/i);
  assert.match(sentText(await simulator.sendText("Sri Local Temple")).join("\n"), /Google email/i);
  const completed = await simulator.sendText("admin@example.com");
  assert.match(sentText(completed).join("\n"), /registered/);
  assert.match(JSON.stringify(completed), /Authorize Google/);
});

test("guided receipt-details flow collects fields and renders review buttons", async () => {
  const simulator = await registeredSimulator();
  assert.match(sentText(await simulator.sendText("/adddetails")).join("\n"), /Send Amount/i);
  const payment = await simulator.sendText("-100");
  assert.ok(callbacks(payment).includes("field_choice:paymentMode:0"));
  const review = await simulator.pressButton("field_choice:paymentMode:0");
  assert.match(sentText(review).join("\n"), /Receipt review/);
  assert.match(sentText(review).join("\n"), /-100/);
  assert.ok(callbacks(review).some((value) => value.startsWith("draft_confirm:")));
});

test("receipt-photo flow uses mocked Telegram download and mocked OCR", async () => {
  const simulator = await registeredSimulator();
  assert.match(sentText(await simulator.sendText("/addphoto")).join("\n"), /receipt photo/i);
  const payment = await simulator.sendPhoto();
  assert.match(sentText(payment).join("\n"), /Reading receipt/);
  assert.ok(callbacks(payment).includes("field_choice:paymentMode:0"));
  const review = await simulator.pressButton("field_choice:paymentMode:0");
  assert.match(sentText(review).join("\n"), /₹|Amount|Receipt review/);
});

test("query conversation and direct query command both use the mocked answerer", async () => {
  const simulator = await registeredSimulator();
  assert.match(sentText(await simulator.sendText("/query")).join("\n"), /question about the receipt ledger/i);
  assert.match(sentText(await simulator.sendText("What is total cash?")).join("\n"), /Local answer: What is total cash\?/);
  assert.match(sentText(await simulator.sendText("/query Total UPI?")).join("\n"), /Local answer: Total UPI\?/);
});

test("status command and date callback traverse the real status wiring", async () => {
  const simulator = await registeredSimulator();
  assert.match(sentText(await simulator.sendText("/status")).join("\n"), /Collections/);
  assert.match(sentText(await simulator.pressButton("status_day:2026-10-04")).join("\n"), /Collections/);
});

test("complete-draft and edit-field conversations update reviews", async () => {
  const complete = new TelegramSimulator();
  const incomplete = complete.seedDraft({ amount: 100 });
  const payment = await complete.pressButton(`draft_edit:${incomplete.id}`);
  assert.ok(callbacks(payment).includes("field_choice:paymentMode:0"));
  assert.match(sentText(await complete.pressButton("field_choice:paymentMode:0")).join("\n"), /Receipt review/);

  const edit = new TelegramSimulator();
  const ready = edit.seedDraft({ amount: 100, paymentMode: "Cash" });
  await edit.pressButton(`draft_edit:${ready.id}`);
  assert.match(sentText(await edit.pressButton(`draft_field:${ready.id}:0`)).join("\n"), /Send Amount/i);
  assert.match(sentText(await edit.sendText("250")).join("\n"), /Receipt review/);
});

test("settings add-field and edit-field conversations use real callback routing", async () => {
  const simulator = await registeredSimulator();
  const settings = await simulator.sendText("/settings");
  assert.ok(callbacks(settings).includes("settings_add"));
  assert.match(sentText(await simulator.pressButton("settings_add")).join("\n"), /Field label/);
  assert.match(sentText(await simulator.sendText("Reference")).join("\n"), /Choose how this field/i);
  assert.match(sentText(await simulator.pressButton("schema_type:text")).join("\n"), /OCR should look for/i);
  assert.match(sentText(await simulator.sendText("Reference number")).join("\n"), /Required/i);
  assert.match(sentText(await simulator.sendText("no")).join("\n"), /Reference.*added/i);

  const field = simulator.currentTemple()?.schema.fields.find((candidate) => candidate.label === "Reference");
  assert.ok(field);
  await simulator.pressButton(`settings_action:rename:${field.key}`);
  assert.match(sentText(await simulator.sendText("Reference Code")).join("\n"), /Field updated/i);
  assert.equal(simulator.currentTemple()?.schema.fields.find((candidate) => candidate.key === field.key)?.label, "Reference Code");
});

test("confirmation, QR retry route, and private receipt delivery use mocked integrations", async () => {
  const simulator = new TelegramSimulator();
  const draft = simulator.seedDraft({ amount: 100, paymentMode: "Cash" });
  const confirmed = await simulator.pressButton(`draft_confirm:${draft.id}`);
  assert.match(sentText(confirmed).join("\n"), /Saved receipt/);
  assert.ok(confirmed.some((action) => action.method === "sendPhoto"));

  const temple = simulator.currentTemple()!;
  const retriedQr = await simulator.pressButton(`receipt_qr:${temple.id}:${draft.receiptCode}`);
  assert.ok(retriedQr.some((action) => action.method === "sendPhoto"));
  const privateReceipt = await simulator.sendPrivateStart(receiptPayload(temple.id, draft.receiptCode));
  assert.match(sentText(privateReceipt).join("\n"), /Local Temple/);
});

test("disconnect, reconnect, and supergroup-upgrade events traverse the real pipeline", async () => {
  const simulator = await registeredSimulator();
  assert.match(sentText(await simulator.sendText("/disconnect")).join("\n"), /Google authorization is required/i);
  assert.match(JSON.stringify(await simulator.sendText("/reconnect")), /Authorize Google/);
  simulator.connectGoogle();
  await simulator.sendSupergroupUpgrade(-1002002);
  assert.deepEqual(simulator.lastUpgrade(), { oldId: "-1001", newId: "-1002002" });
});
