import type { MiddlewareFn } from "grammy";
import type { AppContext } from "./context.js";
import type { BotDependencies } from "./dependencies.js";
import { VaultUnavailableError } from "../integrations/google-token-vault.js";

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

export type AccessRole = "administrator" | "member";
export type AccessAction = "google_reconnect" | "use_bot";
export type AccessLock = "google_auth_required" | "billing_required";

export class AccessPolicy {
  allows(role: AccessRole, action: AccessAction, locks: readonly AccessLock[]): boolean {
    if (locks.includes("billing_required")) return false;
    if (locks.includes("google_auth_required")) return role === "administrator" && action === "google_reconnect";
    return true;
  }
}

/** Reusable action gate for Google authorization and future billing locks. */
export function requireAllowedAction(deps: BotDependencies, policy = new AccessPolicy()): MiddlewareFn<AppContext> {
  return async (ctx, next) => {
    if (!isGroupChat(ctx) || !ctx.chat || !ctx.from) { await next(); return; }
    const temple = await deps.temples.findByGroupChatId(String(ctx.chat.id));
    if (!temple) {
      const isCommand = ctx.msg?.text?.trim().startsWith("/") ?? false;
      if (isCommand || ctx.callbackQuery) {
        await deps.commandMenu.syncUnregistered(String(ctx.chat.id)).catch(() => undefined);
      }
      await next();
      return;
    }

    let refreshToken: string | undefined;
    try { refreshToken = await deps.googleTokens.get(temple.id); }
    catch (error) {
      if (error instanceof VaultUnavailableError) {
        await ctx.reply("Credential storage is temporarily unavailable. Please try again shortly.");
        return;
      }
      throw error;
    }
    const locks: AccessLock[] = !refreshToken || !temple.sheetId ? ["google_auth_required"] : [];
    if (locks.length === 0) { await next(); return; }

    let role: AccessRole = "member";
    try {
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id);
      if (isAdministratorStatus(member.status)) role = "administrator";
    } catch { /* Fail closed as a normal member. */ }
    const command = ctx.msg?.text?.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
    const action: AccessAction = command === "/reconnect" || command.startsWith("/reconnect@") ? "google_reconnect" : "use_bot";
    if (policy.allows(role, action, locks)) { await next(); return; }

    await deps.commandMenu.syncLocked(String(ctx.chat.id)).catch(() => undefined);
    await deps.conversations.delete(`${ctx.chat.id}:${ctx.from.id}`).catch(() => undefined);
    if (ctx.callbackQuery) {
      const messageId = ctx.callbackQuery.message?.message_id;
      if (messageId) await ctx.api.editMessageReplyMarkup(ctx.chat.id, messageId, { reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
      await ctx.answerCallbackQuery({ text: role === "administrator" ? "Run /reconnect to authorize Google." : "Ask an admin to reconnect Google." });
      return;
    }
    await ctx.reply(role === "administrator"
      ? "Google authorization is required. Run /reconnect with the configured administrator account."
      : "MandirDesk is locked until reauthorized. Ask your group administrator to run /reconnect.");
  };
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
