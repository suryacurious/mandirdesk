import type { MiddlewareFn } from "grammy";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";

export function isReplacingFlowCommand(text: string, botUsername: string): boolean {
  const command = text.trim().split(/\s+/, 1)[0]?.toLowerCase();
  const username = botUsername.replace(/^@/, "").toLowerCase();
  return ["register", "reconnect", "adddetails", "addphoto", "query"].some((name) =>
    command === `/${name}` || command === `/${name}@${username}`,
  );
}

export function resetActiveConversation(deps: AppDependencies): MiddlewareFn<AppContext> {
  return async (ctx, next) => {
    const text = ctx.msg?.text;
    if (text && ctx.chat && ctx.from && isReplacingFlowCommand(text, deps.config.telegram.botUsername)) {
      await deps.conversations.delete(`${ctx.chat.id}:${ctx.from.id}`);
    }
    await next();
  };
}
