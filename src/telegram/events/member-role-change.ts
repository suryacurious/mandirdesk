import type { Bot } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";

export function registerMemberRoleChange(bot: Bot<AppContext>, deps: AppDependencies): void {
  bot.on("chat_member", async (ctx) => {
    const chatType = ctx.chat.type;
    if (chatType !== "group" && chatType !== "supergroup") return;
    await deps.commandMenu.clearMemberOverride(String(ctx.chat.id), String(ctx.chatMember.new_chat_member.user.id));
  });
}
