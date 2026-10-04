import type { MiddlewareFn } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";
import { VaultUnavailableError } from "../../platform/google/token-vault";
import { GoogleAuthorizationRequiredError, GoogleSheetNotFoundError } from "../../types/integrations";

export function isGroupChat(ctx: AppContext): boolean {
  return ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
}

export function isAdministratorStatus(status: string): boolean {
  return status === "administrator" || status === "creator";
}

export type AccessRole = "administrator" | "member";
export type AccessAction = "google_reconnect" | "show_help" | "use_bot";
export type AccessLock = "google_auth_required" | "billing_required";

export class AccessPolicy {
  allows(role: AccessRole, action: AccessAction, locks: readonly AccessLock[]): boolean {
    if (action === "show_help") return true;
    if (locks.includes("billing_required")) return false;
    if (locks.includes("google_auth_required")) return role === "administrator" && action === "google_reconnect";
    return true;
  }
}

/** Reusable action gate for Google authorization and future billing locks. */
export function requireAllowedAction(deps: AppDependencies, policy = new AccessPolicy()): MiddlewareFn<AppContext> {
  return async (ctx, next) => {
    if (!isGroupChat(ctx) || !ctx.chat || !ctx.from) { await next(); return; }
    const temple = await deps.temples.findByGroupChatId(String(ctx.chat.id));
    if (!temple) {
      const isCommand = ctx.msg?.text?.trim().startsWith("/") ?? false;
      if (isCommand || ctx.callbackQuery) {
        await deps.commandMenu.syncGroup(String(ctx.chat.id), "unregistered").catch(() => undefined);
      }
      await next();
      return;
    }

    const command = ctx.msg?.text?.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
    const callback = ctx.callbackQuery?.data ?? "";
    const action: AccessAction = command === "/help" || command.startsWith("/help@")
      ? "show_help"
      : command === "/reconnect" || command.startsWith("/reconnect@") || callback === "menu:reconnect"
        ? "google_reconnect"
        : "use_bot";

    let refreshToken: string | undefined;
    try { refreshToken = await deps.googleTokens.get(temple.id); }
    catch (error) {
      if (error instanceof VaultUnavailableError) {
        await ctx.reply("Credential storage is temporarily unavailable. Please try again shortly.");
        return;
      }
      throw error;
    }
    let connectionFailure: "authorization" | "sheet" | undefined = !refreshToken || !temple.sheetId ? "authorization" : undefined;
    if (!connectionFailure && action === "use_bot") {
      try { await deps.googleAccess.verify(temple); }
      catch (error) {
        if (error instanceof GoogleAuthorizationRequiredError) connectionFailure = "authorization";
        else if (error instanceof GoogleSheetNotFoundError) {
          await deps.googleTokens.delete(temple.id);
          connectionFailure = "sheet";
        } else {
          if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text: "Google is temporarily unavailable. Please try again." });
          else await ctx.reply("Google is temporarily unavailable. Please try again shortly.");
          return;
        }
      }
    }
    const locks: AccessLock[] = connectionFailure ? ["google_auth_required"] : [];
    if (locks.length === 0) { await next(); return; }

    let role: AccessRole = "member";
    try {
      const member = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id);
      if (isAdministratorStatus(member.status)) role = "administrator";
    } catch { /* Fail closed as a normal member. */ }
    if (policy.allows(role, action, locks)) { await next(); return; }

    await deps.commandMenu.syncGroup(String(ctx.chat.id), "locked").catch(() => undefined);
    await deps.conversations.delete(`${ctx.chat.id}:${ctx.from.id}`).catch(() => undefined);
    if (ctx.callbackQuery) {
      const messageId = ctx.callbackQuery.message?.message_id;
      if (messageId) await ctx.api.editMessageReplyMarkup(ctx.chat.id, messageId, { reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
      await ctx.answerCallbackQuery({ text: connectionFailure === "sheet"
        ? "The configured Google Sheet is unavailable. Ask an admin to reconnect."
        : role === "administrator" ? "Run /reconnect to authorize Google." : "Ask an admin to reconnect Google." });
      return;
    }
    await ctx.reply(connectionFailure === "sheet"
      ? "The configured Google Sheet is unavailable to this account. Restore or share it, then run /reconnect."
      : role === "administrator"
      ? "Google authorization is required. Run /reconnect with the configured administrator account."
      : "MandirDesk is locked until reauthorized. Ask your group administrator to run /reconnect.");
  };
}
