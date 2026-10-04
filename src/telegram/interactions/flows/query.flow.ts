import type { Context } from "grammy";
import type { AppDependencies } from "../../../dependencies";
import { askText, type ConversationHandle } from "../guided-input";
import { queryAnswerForTelegram, sheetOperationFailure } from "../messages";

export function queryFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context): Promise<void> => {
    const question = await askText(conversation, ctx, "Reply with your question about the receipt ledger:");
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(String(ctx.chat?.id ?? "")));
    if (!temple) {
      await ctx.reply("This group is not registered.");
      return;
    }
    await ctx.replyWithChatAction("typing").catch(() => undefined);
    try {
      const answer = await conversation.external(() => deps.ledgerQuery.answer(temple, question));
      const rendered = queryAnswerForTelegram(answer);
      await ctx.reply(rendered.html, { parse_mode: "HTML" }).catch(() => ctx.reply(rendered.plain));
    } catch (error) {
      console.error("Ledger query failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply(sheetOperationFailure(error, "I couldn't query the ledger right now. Please try again."));
    }
  };
}
