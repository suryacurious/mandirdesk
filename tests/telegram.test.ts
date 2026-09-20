import assert from "node:assert/strict";
import test from "node:test";
import type { BotDependencies } from "../src/telegram/dependencies.js";
import { BotContext, GroupContext, PrivateContext, type AppContext } from "../src/telegram/context.js";
import { REGISTERED_PUBLIC_COMMANDS } from "../src/telegram/menus.js";
import type { ReceiptDraft } from "../src/types/receipt.js";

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

test("draft callbacks allow the sender or a current Telegram admin", async () => {
  const owned = BotContext.from(context("group", 7), dependencies) as GroupContext;
  const admin = BotContext.from(context("group", 8, [8]), dependencies) as GroupContext;
  const other = BotContext.from(context("group", 9, [8]), dependencies) as GroupContext;
  assert.equal(await owned.canManage(draft("7")), true);
  assert.equal(await admin.canManage(draft("7")), true);
  assert.equal(await other.canManage(draft("7")), false);
});

test("registered menus expose only the agreed group commands", () => {
  assert.deepEqual(REGISTERED_PUBLIC_COMMANDS.map(({ command }) => command), ["help", "adddetails", "addphoto", "status"]);
  const commands: readonly string[] = REGISTERED_PUBLIC_COMMANDS.map(({ command }) => command);
  assert.equal(commands.includes("cancel"), false);
  assert.equal(commands.includes("addquick"), false);
  assert.equal(commands.includes("start"), false);
});
