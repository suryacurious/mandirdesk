import type { Bot } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";

/**
 * Handles Telegram upgrading a basic group into a supergroup.
 * Telegram assigns a new chat ID during the upgrade, so every persisted
 * reference to the old chat ID must move before later updates arrive.
 */
export function registerSupergroupUpgrade(bot: Bot<AppContext>, deps: AppDependencies): void {
  bot.on("message:migrate_to_chat_id", async (ctx) => {
    const oldGroupChatId = String(ctx.chat.id);
    const newGroupChatId = String(ctx.msg.migrate_to_chat_id);
    await deps.supergroupUpgrade.updateChatId(oldGroupChatId, newGroupChatId);
    const temple = await deps.temples.findByGroupChatId(newGroupChatId);
    const connected = Boolean(temple?.sheetId && await deps.googleTokens.get(temple.id));
    await deps.commandMenu.syncGroup(newGroupChatId, !temple ? "unregistered" : connected ? "connected" : "locked");
  });
}
