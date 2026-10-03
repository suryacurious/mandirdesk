import assert from "node:assert/strict";
import test from "node:test";
import type { BotDependencies } from "../src/telegram/dependencies.js";
import { BotContext, GroupContext, PrivateContext, type AppContext } from "../src/telegram/context.js";
import { REGISTERED_PUBLIC_COMMANDS, TelegramCommandMenu } from "../src/telegram/menus.js";
import type { ReceiptDraft } from "../src/types/receipt.js";
import { parseReceiptPayload, receiptPayload } from "../src/integrations/qr.js";
import { staleConversationSkip } from "../src/telegram/callbacks.js";
import { isReplacingFlowCommand } from "../src/telegram/index.js";
import { datePickerKeyboard, isSingleEmail } from "../src/telegram/conversations.js";
import { AccessPolicy, administratorInviteUrl, isAdministratorStatus, requireAllowedAction, requireBotAdministrator } from "../src/telegram/group-access.js";
import { fieldSettingsKeyboard, formatStatus, reorderSettingsKeyboard, reorderSettingsText, settingsKeyboard, statusKeyboard } from "../src/telegram/presentation.js";
import type { Temple } from "../src/types/receipt.js";

const dependencies = {} as BotDependencies;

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

test("bot administrator access gate covers all group middleware", async () => {
  let continued = 0;
  const replies: Array<{ text: string; url: string | undefined }> = [];
  const deps = {
    config: { telegram: { requireBotAdmin: true, botUsername: "MandirDeskTestBot" } },
  } as unknown as BotDependencies;
  const raw = context("group", 7);
  Object.assign(raw, {
    me: { id: 100, is_bot: true, first_name: "MandirDesk", username: "MandirDeskTestBot" },
    api: { getChatMember: async () => ({ status: "member" }) },
    reply: async (text: string, options?: { reply_markup?: { inline_keyboard?: Array<Array<{ url?: string }>> } }) => {
      replies.push({ text, url: options?.reply_markup?.inline_keyboard?.[0]?.[0]?.url });
      return {};
    },
  });
  await requireBotAdministrator(deps)(raw, async () => { continued += 1; });
  assert.equal(continued, 0);
  assert.match(replies[0]?.text ?? "", /must be a group administrator/);
  assert.equal(replies[0]?.url, "https://t.me/MandirDeskTestBot?startgroup&admin=manage_chat");

  Object.assign(raw, { api: { getChatMember: async () => ({ status: "administrator" }) } });
  await requireBotAdministrator(deps)(raw, async () => { continued += 1; });
  assert.equal(continued, 1);

  deps.config.telegram.requireBotAdmin = false;
  Object.assign(raw, { api: { getChatMember: async () => { throw new Error("must not query"); } } });
  await requireBotAdministrator(deps)(raw, async () => { continued += 1; });
  assert.equal(continued, 2);
});

test("Telegram administrator status and promotion link are explicit", () => {
  assert.equal(isAdministratorStatus("administrator"), true);
  assert.equal(isAdministratorStatus("creator"), true);
  assert.equal(isAdministratorStatus("member"), false);
  assert.equal(
    administratorInviteUrl("@MandirDeskTestBot"),
    "https://t.me/MandirDeskTestBot?startgroup&admin=manage_chat",
  );
});

test("shared access policy allows only administrator reconnect while Google is locked", () => {
  const policy = new AccessPolicy();
  assert.equal(policy.allows("administrator", "google_reconnect", ["google_auth_required"]), true);
  assert.equal(policy.allows("member", "google_reconnect", ["google_auth_required"]), false);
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
    commandMenu: { syncLocked: async () => undefined },
    conversations: { delete: async () => undefined },
  } as unknown as BotDependencies;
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
    commandMenu: { syncUnregistered: async (groupChatId: string) => { synchronized = groupChatId; } },
  } as unknown as BotDependencies;
  const raw = context("group", 7);
  Object.assign(raw, { msg: { text: "/help", message_id: 1 } });
  await requireAllowedAction(deps)(raw, async () => { continued += 1; });
  assert.equal(synchronized, "-1001");
  assert.equal(continued, 1);
});

test("help remains useful to every user before registration", async () => {
  const replies: string[] = [];
  const raw = context("group", 7);
  raw.reply = async (text: string) => { replies.push(text); return {} as never; };
  const deps = {
    templeService: { findByGroup: async () => undefined },
    commandMenu: { clearMemberOverride: async () => undefined, syncTemple: async () => undefined },
  } as unknown as BotDependencies;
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
    totals: { totalCash: index * 10, totalUpi: index * 20, grandTotal: index * 30 },
  }));
  const text = formatStatus({
    selected: days[6]!, days,
    periodTotal: { totalCash: 210, totalUpi: 420, grandTotal: 630 },
    allTimeTotal: { totalCash: 1000, totalUpi: 2000, grandTotal: 3000 },
  });
  assert.match(text, /Cash: <b>₹60<\/b>/);
  assert.match(text, /7-day total: <b>₹630<\/b>/);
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

test("registered menus expose only the agreed group commands", () => {
  assert.deepEqual(REGISTERED_PUBLIC_COMMANDS.map(({ command }) => command), ["help", "adddetails", "addphoto", "status", "query"]);
  const commands: readonly string[] = REGISTERED_PUBLIC_COMMANDS.map(({ command }) => command);
  assert.equal(commands.includes("cancel"), false);
  assert.equal(commands.includes("addquick"), false);
  assert.equal(commands.includes("start"), false);
});

test("registered menu synchronization sets member and administrator chat scopes", async () => {
  const calls: Array<{ commands: readonly { command: string }[]; scope: { type: string; chat_id?: number } }> = [];
  const api = {
    setMyCommands: async (commands: readonly { command: string }[], options: { scope: { type: string; chat_id?: number } }) => {
      calls.push({ commands, scope: options.scope });
      return true;
    },
  };
  await new TelegramCommandMenu(api as never).syncTemple("-5518491624");
  assert.deepEqual(calls.map(({ scope }) => scope), [
    { type: "chat", chat_id: -5518491624 },
    { type: "chat_administrators", chat_id: -5518491624 },
  ]);
  assert.deepEqual(calls[0]?.commands.map(({ command }) => command), ["help", "adddetails", "addphoto", "status", "query"]);
  assert.deepEqual(calls[1]?.commands.map(({ command }) => command), ["help", "adddetails", "addphoto", "status", "query", "settings", "disconnect"]);
});

test("unregistered menu overrides stale chat scopes with only help and admin register", async () => {
  const calls: Array<{ commands: string[]; scope: string }> = [];
  const api = {
    setMyCommands: async (commands: Array<{ command: string }>, options: { scope: { type: string } }) => {
      calls.push({ commands: commands.map((item) => item.command), scope: options.scope.type });
    },
  };
  await new TelegramCommandMenu(api as never).syncUnregistered("-5518491624");
  assert.deepEqual(calls, [
    { commands: ["help"], scope: "chat" },
    { commands: ["help", "register"], scope: "chat_administrators" },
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
