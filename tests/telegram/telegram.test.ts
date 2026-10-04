import assert from "node:assert/strict";
import test from "node:test";
import { isCompletedInteractionError } from "../../src/telegram/middleware/error-handler";
import type { AppDependencies } from "../../src/dependencies";
import { BotContext, GroupContext, PrivateContext, type AppContext } from "../../src/telegram/context";
import { REGISTERED_PUBLIC_COMMANDS, TelegramCommandMenu } from "../../src/telegram/command-menu";
import type { ReceiptDraft } from "../../src/types/receipt";
import { parseReceiptPayload, receiptPayload } from "../../src/platform/qr";
import { staleConversationSkip } from "../../src/telegram/interactions/cleanup";
import { groupAdmissionMessage } from "../../src/telegram/events/bot-membership";
import { isReplacingFlowCommand } from "../../src/telegram/middleware/reset-active-conversation";
import { datePickerKeyboard } from "../../src/telegram/interactions/calendar";
import { isSingleEmail } from "../../src/telegram/interactions/guided-input";
import { AccessPolicy, isAdministratorStatus, requireAllowedAction } from "../../src/telegram/middleware/access-control";
import { commandPanelKeyboard, fieldSettingsKeyboard, reorderSettingsKeyboard, settingsKeyboard, statusKeyboard } from "../../src/telegram/interactions/keyboards";
import { formatStatus, reorderSettingsText } from "../../src/telegram/interactions/messages";
import type { Temple } from "../../src/types/receipt";
import { templeFixture } from "../support/fixtures";
import { GoogleSheetNotFoundError } from "../../src/types/integrations";

const dependencies = {} as AppDependencies;

function context(chatType: "group" | "private", userId: number, adminIds: number[] = []): AppContext {
  return {
    chat: { id: chatType === "private" ? userId : -1001, type: chatType },
    from: { id: userId, is_bot: false, first_name: "Tester" },
    getChatAdministrators: async () => adminIds.map((id) => ({ status: "administrator", user: { id, is_bot: false, first_name: "Admin" }, can_be_edited: false, can_manage_chat: true, can_delete_messages: true, can_manage_video_chats: true, can_restrict_members: true, can_promote_members: false, can_change_info: true, can_invite_users: true, can_post_stories: false, can_edit_stories: false, can_delete_stories: false, is_anonymous: false })),
  } as unknown as AppContext;
}

function draft(owner: string): ReceiptDraft {
  const now = new Date("2026-09-20T00:00:00Z");
  return { id: "draft", receiptCode: "receipt", templeId: "temple", groupChatId: "-1001", createdByUserId: owner, schema: { version: 1, fields: [] }, data: { values: {} }, status: "pending", createdAt: now, updatedAt: now };
}

test("Telegram contexts route group and private chats separately", () => {
  assert.ok(BotContext.from(context("group", 1), dependencies) instanceof GroupContext);
  assert.ok(BotContext.from(context("private", 1), dependencies) instanceof PrivateContext);
});

test("Telegram administrator statuses are explicit", () => {
  assert.equal(isAdministratorStatus("administrator"), true);
  assert.equal(isAdministratorStatus("creator"), true);
  assert.equal(isAdministratorStatus("member"), false);
});

test("replayed callback and unchanged-message errors are safe to acknowledge", () => {
  assert.equal(isCompletedInteractionError(new Error("400: Bad Request: query is too old and response timeout expired or query ID is invalid")), true);
  assert.equal(isCompletedInteractionError({ error: new Error("400: Bad Request: message is not modified") }), true);
  assert.equal(isCompletedInteractionError(new Error("400: Bad Request: chat not found")), false);
});

test("bot admission message follows the current group state", () => {
  assert.match(groupAdmissionMessage(false, false), /\/register/);
  assert.match(groupAdmissionMessage(true, false), /\/reconnect/);
  assert.match(groupAdmissionMessage(true, true), /\/help/);
});

test("shared access policy allows only administrator reconnect while Google is locked", () => {
  const policy = new AccessPolicy();
  assert.equal(policy.allows("administrator", "google_reconnect", ["google_auth_required"]), true);
  assert.equal(policy.allows("member", "google_reconnect", ["google_auth_required"]), false);
  assert.equal(policy.allows("member", "show_help", ["google_auth_required"]), true);
  assert.equal(policy.allows("administrator", "use_bot", ["google_auth_required"]), false);
  assert.equal(policy.allows("administrator", "google_reconnect", ["billing_required"]), false);
  assert.equal(policy.allows("member", "use_bot", []), true);
});

test("Google lock middleware admits admin /reconnect and blocks members", async () => {
  let continued = 0;
  const replies: string[] = [];
  const source = {
    id: "temple", groupChatId: "-1001", name: "Temple", sheetId: "", ownerEmail: "admin@example.com",
    schema: { version: 1, fields: [] }, createdAt: new Date(),
  } satisfies Temple;
  const deps = {
    temples: { findByGroupChatId: async () => source },
    googleTokens: { get: async () => undefined },
    commandMenu: { syncGroup: async () => undefined },
    conversations: { delete: async () => undefined },
  } as unknown as AppDependencies;
  const raw = context("group", 7);
  Object.assign(raw, {
    msg: { text: "/reconnect", message_id: 1 },
    api: { getChatMember: async () => ({ status: "administrator" }) },
    reply: async (text: string) => { replies.push(text); return {}; },
  });
  await requireAllowedAction(deps)(raw, async () => { continued += 1; });
  assert.equal(continued, 1);

  Object.assign(raw, { api: { getChatMember: async () => ({ status: "member" }) } });
  await requireAllowedAction(deps)(raw, async () => { continued += 1; });
  assert.equal(continued, 1);
  assert.match(replies.at(-1) ?? "", /Ask your group administrator to run \/reconnect/);
});

test("unregistered group commands replace stale Telegram menu scopes", async () => {
  let synchronized = "";
  let continued = 0;
  const deps = {
    temples: { findByGroupChatId: async () => undefined },
    commandMenu: { syncGroup: async (groupChatId: string) => { synchronized = groupChatId; } },
  } as unknown as AppDependencies;
  const raw = context("group", 7);
  Object.assign(raw, { msg: { text: "/help", message_id: 1 } });
  await requireAllowedAction(deps)(raw, async () => { continued += 1; });
  assert.equal(synchronized, "-1001");
  assert.equal(continued, 1);
});

test("Google gate blocks a token whose configured Sheet is inaccessible", async () => {
  let continued = 0;
  let menuState = "";
  let deleted = false;
  const replies: string[] = [];
  const source = templeFixture();
  const deps = {
    temples: { findByGroupChatId: async () => source },
    googleTokens: { get: async () => "token", delete: async () => { deleted = true; } },
    googleAccess: { verify: async () => { throw new GoogleSheetNotFoundError(); } },
    commandMenu: { syncGroup: async (_group: string, state: string) => { menuState = state; } },
    conversations: { delete: async () => undefined },
  } as unknown as AppDependencies;
  const raw = context("group", 7);
  Object.assign(raw, {
    msg: { text: "/status", message_id: 1 },
    api: { getChatMember: async () => ({ status: "member" }) },
    reply: async (text: string) => { replies.push(text); return {}; },
  });

  await requireAllowedAction(deps)(raw, async () => { continued += 1; });

  assert.equal(continued, 0);
  assert.equal(deleted, true);
  assert.equal(menuState, "locked");
  assert.match(replies[0] ?? "", /configured Google Sheet is unavailable/);
});

test("temporary Google failure does not delete the stored token", async () => {
  let deleted = false;
  let synchronized = false;
  const replies: string[] = [];
  const deps = {
    temples: { findByGroupChatId: async () => templeFixture() },
    googleTokens: { get: async () => "token", delete: async () => { deleted = true; } },
    googleAccess: { verify: async () => { throw new Error("Google HTTP 503"); } },
    commandMenu: { syncGroup: async () => { synchronized = true; } },
  } as unknown as AppDependencies;
  const raw = context("group", 7);
  Object.assign(raw, {
    msg: { text: "/status", message_id: 1 },
    reply: async (text: string) => { replies.push(text); return {}; },
  });

  await requireAllowedAction(deps)(raw, async () => undefined);

  assert.equal(deleted, false);
  assert.equal(synchronized, false);
  assert.match(replies[0] ?? "", /temporarily unavailable/);
});

test("help remains useful to every user before registration", async () => {
  const replies: string[] = [];
  const raw = context("group", 7);
  raw.reply = async (text: string) => { replies.push(text); return {} as never; };
  const deps = {
    registration: { findByGroup: async () => undefined },
    commandMenu: { clearMemberOverride: async () => undefined, syncGroup: async () => undefined },
  } as unknown as AppDependencies;
  await (BotContext.from(raw, deps) as GroupContext).help();
  assert.match(replies[0] ?? "", /records temple receipts/);
  assert.match(replies[0] ?? "", /\/help/);
  assert.doesNotMatch(replies[0] ?? "", /Use \/register/);
});

test("receipt deep links preserve identifiers containing underscores", () => {
  const templeId = "ezDuOTYeC790";
  const receiptCode = "t6hy_KD_dMqM";
  const payload = receiptPayload(templeId, receiptCode);
  assert.ok(payload.startsWith("r2_"));
  assert.ok(payload.length <= 64);
  assert.deepEqual(parseReceiptPayload(payload), { templeId, receiptCode });
  assert.deepEqual(parseReceiptPayload(`r1_${templeId}_${receiptCode}`), { templeId, receiptCode });
});

test("new flow commands replace persisted conversations", () => {
  assert.equal(isReplacingFlowCommand("/adddetails", "mandirdesk_bot"), true);
  assert.equal(isReplacingFlowCommand("/addphoto@mandirdesk_bot", "mandirdesk_bot"), true);
  assert.equal(isReplacingFlowCommand("/register", "mandirdesk_bot"), true);
  assert.equal(isReplacingFlowCommand("/reconnect", "mandirdesk_bot"), true);
  assert.equal(isReplacingFlowCommand("/login", "mandirdesk_bot"), false);
  assert.equal(isReplacingFlowCommand("/query", "mandirdesk_bot"), true);
  assert.equal(isReplacingFlowCommand("/status", "mandirdesk_bot"), false);
  assert.equal(isReplacingFlowCommand("/adddetails@another_bot", "mandirdesk_bot"), false);
});

test("plain private start returns guidance", async () => {
  let reply = "";
  const raw = context("private", 7);
  raw.match = "";
  raw.reply = async (text: string) => { reply = text; return {} as never; };
  await (BotContext.from(raw, dependencies) as PrivateContext).start();
  assert.match(reply, /Welcome to MandirDesk/);
  assert.match(reply, /receipt QR/);
});

test("date fields use a navigable selector with optional skip", () => {
  const required = datePickerKeyboard(2026, 9, false).inline_keyboard.flat();
  const optional = datePickerKeyboard(2026, 9, true).inline_keyboard.flat();
  assert.ok(required.some((button) => "callback_data" in button && button.callback_data === "date_pick:2026-09-21"));
  assert.ok(required.some((button) => "callback_data" in button && button.callback_data === "date_nav:2026-08"));
  assert.equal(required.some((button) => "callback_data" in button && button.callback_data === "date_skip"), false);
  assert.ok(optional.some((button) => "callback_data" in button && button.callback_data === "date_skip"));
});

test("registration accepts exactly one Google email", () => {
  assert.equal(isSingleEmail("owner@example.com"), true);
  assert.equal(isSingleEmail("one@example.com,two@example.com"), false);
  assert.equal(isSingleEmail("owner@example.com,"), false);
});

test("status presentation uses INR, a seven-day graph, and daily buttons", () => {
  const days = Array.from({ length: 7 }, (_, index) => ({
    date: `2026-09-${String(14 + index).padStart(2, "0")}`,
    totals: { totalCash: index * 10, totalUpi: index * 20, incomeTotal: index * 30, expenseTotal: 0, grandTotal: index * 30 },
  }));
  const text = formatStatus({
    selected: days[6]!, days,
    periodTotal: { totalCash: 210, totalUpi: 420, incomeTotal: 700, expenseTotal: -70, grandTotal: 630 },
    allTimeTotal: { totalCash: 1000, totalUpi: 2000, incomeTotal: 3400, expenseTotal: -400, grandTotal: 3000 },
  });
  assert.match(text, /Cash: <b>₹60<\/b>/);
  assert.match(text, /7-day total: <b>₹630<\/b>/);
  assert.match(text, /Income: <b>₹700<\/b>/);
  assert.match(text, /Expenses: <b>-₹70<\/b>/);
  assert.match(text, /All time/);
  assert.match(text, /₹3,000/);
  assert.match(text, /█/);
  assert.doesNotMatch(text, /Today \(IST\)/);
  const callbacks = statusKeyboard(days).inline_keyboard.flat()
    .map((button) => "callback_data" in button ? button.callback_data : undefined);
  assert.deepEqual(callbacks, days.map((day) => `status_day:${day.date}`));
});

test("settings expose a dedicated question-order editor", () => {
  const temple = {
    id: "temple", groupChatId: "group", name: "Temple", sheetId: "sheet", ownerEmail: "owner@example.com",
    schema: { version: 1, fields: [
      { key: "name", label: "Name", type: "text", required: false, active: true, ocrHint: "name", displayOrder: 1 },
      { key: "notes", label: "Notes", type: "text", required: false, active: false, ocrHint: "notes", displayOrder: 0 },
    ] },
    createdAt: new Date(),
  } satisfies Temple;
  const settings = settingsKeyboard(temple).inline_keyboard.flat();
  assert.ok(settings.some((button) => "callback_data" in button && button.callback_data === "settings_reorder"));
  const reorder = reorderSettingsKeyboard(temple).inline_keyboard.flat();
  assert.ok(reorder.some((button) => "callback_data" in button && button.callback_data === "settings_move:down:notes"));
  assert.ok(reorder.some((button) => "callback_data" in button && button.callback_data === "settings_move:up:name"));
  assert.match(reorderSettingsText(temple), /Inactive fields stay here but are not asked/);
  assert.ok(reorderSettingsText(temple).indexOf("Notes") < reorderSettingsText(temple).indexOf("Name"));
  const fieldButtons = fieldSettingsKeyboard(temple.schema.fields[0]!, true).inline_keyboard.flat();
  assert.equal(fieldButtons.some((button) => "callback_data" in button && /settings_action:(up|down):/.test(button.callback_data)), false);
  assert.ok(fieldButtons.some((button) => "text" in button && button.text === "Require answer — no skip"));
  assert.ok(fieldButtons.some((button) => "text" in button && button.text === "⏸ Disable field — stop asking"));
  assert.ok(fieldButtons.some((button) => "text" in button && button.text === "← Back to fields menu"));
});

test("draft callbacks allow the sender or a current Telegram admin", async () => {
  const owned = BotContext.from(context("group", 7), dependencies) as GroupContext;
  const admin = BotContext.from(context("group", 8, [8]), dependencies) as GroupContext;
  const other = BotContext.from(context("group", 9, [8]), dependencies) as GroupContext;
  assert.equal(await owned.canManage(draft("7")), true);
  assert.equal(await admin.canManage(draft("7")), true);
  assert.equal(await other.canManage(draft("7")), false);
});

test("completed conversation Skip callbacks are recognized for keyboard cleanup", () => {
  assert.match("date_skip", staleConversationSkip);
  assert.match("skip_field:notes", staleConversationSkip);
  assert.match("field_choice:paymentMode:skip", staleConversationSkip);
  assert.doesNotMatch("field_choice:paymentMode:0", staleConversationSkip);
});

test("live command panel follows state and role", () => {
  const callbacks = (keyboard: ReturnType<typeof commandPanelKeyboard>) => keyboard?.inline_keyboard.flat()
    .map((button) => "callback_data" in button ? button.callback_data : undefined);
  assert.deepEqual(REGISTERED_PUBLIC_COMMANDS.map(({ command }) => command), ["help", "adddetails", "addphoto", "status", "query"]);
  assert.equal(commandPanelKeyboard("unregistered", false), undefined);
  assert.deepEqual(callbacks(commandPanelKeyboard("unregistered", true)), ["menu:register"]);
  assert.deepEqual(callbacks(commandPanelKeyboard("locked", true)), ["menu:reconnect"]);
  assert.deepEqual(callbacks(commandPanelKeyboard("connected", false)), [
    "menu:adddetails", "menu:addphoto", "menu:status", "menu:query",
  ]);
  assert.deepEqual(callbacks(commandPanelKeyboard("connected", true)), [
    "menu:adddetails", "menu:addphoto", "menu:status", "menu:query", "menu:settings", "menu:disconnect",
  ]);
});

test("group menu refresh respects registration, authorization, and Telegram role", async () => {
  const calls: Array<{ commands: readonly { command: string }[]; scope: { type: string; chat_id?: number } }> = [];
  const api = {
    setMyCommands: async (commands: readonly { command: string }[], options: { scope: { type: string; chat_id?: number } }) => {
      calls.push({ commands, scope: options.scope });
      return true;
    },
  };
  const menu = new TelegramCommandMenu(api as never);
  const commandNames = (index: number) => calls[index]?.commands.map(({ command }) => command);
  await menu.syncGroup("-5518491624", "unregistered");
  assert.deepEqual(commandNames(0), ["help"]);
  assert.deepEqual(commandNames(1), ["help", "register"]);
  await menu.syncGroup("-5518491624", "locked");
  assert.deepEqual(commandNames(2), ["help"]);
  assert.deepEqual(commandNames(3), ["help", "reconnect"]);
  await menu.syncGroup("-5518491624", "connected");
  assert.deepEqual(commandNames(4), ["help", "adddetails", "addphoto", "status", "query"]);
  assert.deepEqual(commandNames(5), ["help", "adddetails", "addphoto", "status", "query", "settings", "disconnect"]);
  assert.ok(calls.every(({ scope }) => scope.chat_id === -5518491624));
  assert.deepEqual(calls.map(({ scope }) => scope.type), [
    "chat", "chat_administrators", "chat", "chat_administrators", "chat", "chat_administrators",
  ]);
});

test("legacy member command overrides are cleared so group scopes apply", async () => {
  const calls: Array<{ scope: { type: string; chat_id?: number; user_id?: number } }> = [];
  const api = {
    deleteMyCommands: async (options: { scope: { type: string; chat_id?: number; user_id?: number } }) => {
      calls.push({ scope: options.scope });
      return true;
    },
  };
  const menu = new TelegramCommandMenu(api as never);
  await menu.clearMemberOverride("-5518491624", "687008264");
  assert.deepEqual(calls[0]?.scope, { type: "chat_member", chat_id: -5518491624, user_id: 687008264 });
});
