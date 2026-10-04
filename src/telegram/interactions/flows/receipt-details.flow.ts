import type { Context } from "grammy";
import type { AppDependencies } from "../../../dependencies";
import { showDraftReview } from "../cleanup";
import { collectFields } from "../field-input";
import { telegramDisplayName, type ConversationHandle } from "../guided-input";

export function receiptDetailsFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context): Promise<void> => {
    const groupChatId = String(ctx.chat?.id ?? "");
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(groupChatId));
    if (!temple) return;
    const values = await collectFields(conversation, ctx, deps.groupFields.active(temple), {}, deps.config.app.timezone);
    const draft = await conversation.external(async () => {
      const freshTemple = await deps.temples.findByGroupChatId(groupChatId);
      if (!freshTemple) throw new Error("Temple not found");
      return deps.receiptDrafts.start(freshTemple, String(ctx.from?.id ?? ""), telegramDisplayName(ctx), values);
    });
    await showDraftReview(conversation, deps, ctx, draft);
  };
}
