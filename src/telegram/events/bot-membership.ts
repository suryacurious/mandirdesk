import type { Bot } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";

export function groupAdmissionMessage(registered: boolean, connected: boolean): string {
  if (!registered) return "✅ MandirDesk is ready. A group administrator can use /register to set up this group.";
  if (!connected) return "✅ MandirDesk is ready for authorization. A group administrator can run /reconnect.";
  return "✅ MandirDesk is ready. Use /help to see the available commands.";
}

export function registerBotMembership(bot: Bot<AppContext>, deps: AppDependencies): void {
  bot.on("my_chat_member", async (ctx) => {
    const chatType = ctx.chat.type;
    if (chatType !== "group" && chatType !== "supergroup") return;
    const previous = ctx.myChatMember.old_chat_member.status;
    const current = ctx.myChatMember.new_chat_member.status;
    const wasAbsent = previous === "left" || previous === "kicked";
    const isPresent = current === "member" || current === "restricted" || current === "administrator" || current === "creator";
    if (!wasAbsent || !isPresent) return;
    const temple = await deps.temples.findByGroupChatId(String(ctx.chat.id));
    const connected = temple?.sheetId && await deps.googleTokens.get(temple.id);
    await deps.commandMenu.syncGroup(String(ctx.chat.id), !temple ? "unregistered" : connected ? "connected" : "locked");
    await ctx.reply(groupAdmissionMessage(Boolean(temple), Boolean(connected)));
  });
}
