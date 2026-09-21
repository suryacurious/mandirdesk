import type { MiddlewareFn } from "grammy";
import type { AppContext } from "./context.js";
import type { BotDependencies } from "./dependencies.js";

export function isGroupChat(ctx: AppContext): boolean {
  return ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
}

export function isAdministratorStatus(status: string): boolean {
  return status === "administrator" || status === "creator";
}

export function administratorInviteUrl(botUsername: string): string {
  const username = botUsername.replace(/^@/, "");
  return `https://t.me/${encodeURIComponent(username)}?startgroup&admin=manage_chat`;
}

/** Stops every group command, callback, and conversation update unless the bot is an administrator. */
export function requireBotAdministrator(deps: BotDependencies): MiddlewareFn<AppContext> {
  return async (ctx, next) => {
    if (!deps.config.telegram.requireBotAdmin || !isGroupChat(ctx) || !ctx.chat) {
      await next();
      return;
    }

    try {
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.me.id);
      if (isAdministratorStatus(member.status)) {
        await next();
        return;
      }

      await ctx.reply("MandirDesk must be a group administrator before it can handle commands or receipt flows.", {
        reply_markup: { inline_keyboard: [[{
          text: "Add MandirDesk as admin",
          url: administratorInviteUrl(deps.config.telegram.botUsername),
        }]] },
      });
    } catch (error) {
      console.error("Telegram bot administrator check failed", error instanceof Error ? error.message : "unknown error");
    }
  };
}
