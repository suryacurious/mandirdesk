import type { Context } from "grammy";
import type { Conversation } from "@grammyjs/conversations";

export type ConversationHandle = Conversation<Context, Context>;

export function telegramDisplayName(ctx: Context): string {
  const name = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(" ").trim();
  return name || (ctx.from?.username ? `@${ctx.from.username}` : `Telegram user ${ctx.from?.id ?? ""}`);
}

export function forceReplyOptions(ctx: Context) {
  const messageId = ctx.msg?.message_id;
  return {
    reply_markup: { force_reply: true as const, selective: !ctx.callbackQuery },
    ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
  };
}

function threadedText(ctx: Context, promptId: number, userId: number): boolean {
  return ctx.from?.id === userId && typeof ctx.msg?.text === "string" && ctx.msg.reply_to_message?.message_id === promptId;
}

export async function askText(
  conversation: ConversationHandle,
  ctx: Context,
  prompt: string,
  validate: (value: string) => boolean = (value) => value.length > 0,
): Promise<string> {
  while (true) {
    const sent = await ctx.reply(prompt, forceReplyOptions(ctx));
    const answer = await conversation.waitUntil(
      (candidate) => threadedText(candidate, sent.message_id, ctx.from?.id ?? 0),
      { otherwise: () => conversation.skip({ next: true }) },
    );
    const value = answer.msg?.text?.trim() ?? "";
    if (validate(value)) return value;
    await answer.reply("That value is not valid. Please try again.");
    ctx = answer;
  }
}

export function isReplyToPrompt(ctx: Context, promptId: number, userId: number): boolean {
  return threadedText(ctx, promptId, userId);
}

export function isSingleEmail(value: string): boolean {
  return /^[^\s,@]+@[^\s,@]+\.[^\s,@.]+$/.test(value);
}
