import type { MiddlewareFn } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";

export function refreshMemberCommandMenu(deps: AppDependencies): MiddlewareFn<AppContext> {
  return async (ctx, next) => {
    const chatType = ctx.chat?.type;
    const user = ctx.from;
    if ((chatType === "group" || chatType === "supergroup") && ctx.chat && user) {
      try {
        await deps.commandMenu.clearMemberOverride(String(ctx.chat.id), String(user.id));
      } catch (error) {
        console.error("Telegram member role refresh failed", error instanceof Error ? error.message : "unknown error");
      }
    }
    await next();
  };
}
