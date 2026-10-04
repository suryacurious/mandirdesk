import type { Context } from "grammy";
import type { ReceiptDraft } from "../../types/receipt";
import type { AppContext } from "../context";
import type { AppDependencies } from "../../dependencies";
import type { ConversationHandle } from "./guided-input";
import { draftKeyboard } from "./keyboards";
import { formatDraft } from "./messages";

export async function showDraftReview(
  conversation: ConversationHandle,
  deps: AppDependencies,
  ctx: Context,
  draft: ReceiptDraft,
): Promise<void> {
  const message = await ctx.reply(formatDraft(draft), { parse_mode: "HTML", reply_markup: draftKeyboard(draft) });
  await conversation.external(() => deps.receiptDrafts.trackInteractiveMessage(draft.id, message.message_id));
}

export async function disableDraftKeyboards(ctx: AppContext, draft: Pick<ReceiptDraft, "interactiveMessageIds">): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  await Promise.all((draft.interactiveMessageIds ?? []).map((messageId) =>
    ctx.api.editMessageReplyMarkup(chatId, messageId, { reply_markup: { inline_keyboard: [] } }).catch(() => undefined),
  ));
}

export const staleConversationSkip = /^(?:date_skip|skip_field:[^:]+|field_choice:[^:]+:skip)$/;

export async function dismissStaleConversationSkip(ctx: AppContext): Promise<void> {
  const chatId = ctx.chat?.id;
  const message = ctx.callbackQuery?.message;
  const messageId = message?.message_id;
  if (chatId !== undefined && messageId !== undefined) {
    const text = message && "text" in message ? message.text : undefined;
    if (text) {
      const updated = text.endsWith(" - Skipped") ? text : `${text} - Skipped`;
      await ctx.api.editMessageText(chatId, messageId, updated, {
        reply_markup: { inline_keyboard: [] },
      }).catch(() => undefined);
    } else {
      await ctx.api.editMessageReplyMarkup(chatId, messageId, {
        reply_markup: { inline_keyboard: [] },
      }).catch(() => undefined);
    }
  }
  await ctx.answerCallbackQuery({ text: "Skipped" });
}
