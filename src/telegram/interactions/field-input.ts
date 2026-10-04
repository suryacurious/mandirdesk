import { InlineKeyboard, type Context } from "grammy";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../../types/receipt";
import { normalizeFieldValue } from "../../types/receipt-fields";
import { buttonData } from "./button-data";
import { askDate } from "./calendar";
import { forceReplyOptions, isReplyToPrompt, type ConversationHandle } from "./guided-input";

export async function askFieldType(
  conversation: ConversationHandle,
  ctx: Context,
): Promise<"text" | "date" | "number" | "choice"> {
  const keyboard = new InlineKeyboard()
    .text("Text", buttonData.schemaType("text")).text("Date", buttonData.schemaType("date")).row()
    .text("Number", buttonData.schemaType("number")).text("Allowed options", buttonData.schemaType("choice"));
  const prompt = await ctx.reply("Choose how this field should be answered:", { reply_markup: keyboard });
  const answer = await conversation.waitUntil((candidate) => {
    const data = candidate.callbackQuery?.data;
    return candidate.from?.id === ctx.from?.id
      && candidate.callbackQuery?.message?.message_id === prompt.message_id
      && typeof data === "string" && /^schema_type:(text|date|number|choice)$/.test(data);
  }, { otherwise: () => conversation.skip({ next: true }) });
  await answer.answerCallbackQuery();
  const type = answer.callbackQuery!.data!.split(":")[1] as "text" | "date" | "number" | "choice";
  await answer.api.editMessageText(ctx.chat!.id, prompt.message_id, `Field type: ${type === "choice" ? "Allowed options" : type}`).catch(() => undefined);
  return type;
}

export async function askField(
  conversation: ConversationHandle,
  ctx: Context,
  field: ReceiptFieldDefinition,
  timezone: string,
): Promise<ReceiptFieldValue> {
  if (field.type === "date") return askDate(conversation, ctx, field, timezone);
  if (field.type === "choice" && field.choices?.length) {
    const keyboard = new InlineKeyboard();
    field.choices.forEach((choice, index) => keyboard.text(choice, buttonData.fieldChoice(field.key, index)));
    if (!field.required) keyboard.text("Skip", buttonData.fieldChoice(field.key, "skip"));
    const messageId = ctx.msg?.message_id;
    const prompt = await ctx.reply(`Choose ${field.label}:`, {
      reply_markup: keyboard,
      ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
    });
    const answer = await conversation.waitUntil((candidate) => {
      const data = candidate.callbackQuery?.data;
      return candidate.from?.id === ctx.from?.id
        && candidate.callbackQuery?.message?.message_id === prompt.message_id
        && typeof data === "string" && data.startsWith(`field_choice:${field.key}:`);
    }, { otherwise: () => conversation.skip({ next: true }) });
    const selected = answer.callbackQuery?.data?.split(":").at(-1);
    await answer.answerCallbackQuery();
    if (selected === "skip") {
      await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: skipped`).catch(() => undefined);
      return "";
    }
    const choice = field.choices[Number(selected)];
    if (choice === undefined) return "";
    await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: ${choice}`).catch(() => undefined);
    return choice;
  }
  while (true) {
    const suffix = field.required ? "" : " (optional)";
    const prompt = await ctx.reply(`Send ${field.label}${suffix}:`, forceReplyOptions(ctx));
    let skipMessageId: number | undefined;
    if (!field.required) {
      const skip = await ctx.reply(`Skip ${field.label}?`, { reply_markup: new InlineKeyboard().text("Skip", buttonData.skipField(field.key)) });
      skipMessageId = skip.message_id;
    }
    const answer = await conversation.waitUntil((candidate) => {
      const text = isReplyToPrompt(candidate, prompt.message_id, ctx.from?.id ?? 0);
      const skip = candidate.from?.id === ctx.from?.id
        && candidate.callbackQuery?.message?.message_id === skipMessageId
        && candidate.callbackQuery?.data === buttonData.skipField(field.key);
      return text || skip;
    }, { otherwise: () => conversation.skip({ next: true }) });
    if (answer.callbackQuery?.data) {
      await answer.answerCallbackQuery();
      if (skipMessageId) {
        await answer.api.editMessageText(ctx.chat?.id ?? 0, skipMessageId, `Skip ${field.label}? - Skipped`).catch(() => undefined);
      }
      return "";
    }
    const value = normalizeFieldValue(field, answer.msg?.text ?? "");
    if (value !== undefined) {
      if (skipMessageId) {
        await answer.api.editMessageText(ctx.chat?.id ?? 0, skipMessageId, `${field.label}: provided`).catch(() => undefined);
      }
      return value;
    }
    if (skipMessageId) {
      await answer.api.editMessageText(ctx.chat?.id ?? 0, skipMessageId, `${field.label}: previous entry was invalid`).catch(() => undefined);
    }
    await answer.reply(field.type === "number" ? "Enter a number. Use a negative value for an expense." : `Enter one of: ${field.choices?.join(", ") ?? "a valid value"}.`);
    ctx = answer;
  }
}

export async function collectFields(
  conversation: ConversationHandle,
  ctx: Context,
  fields: ReceiptFieldDefinition[],
  initial: Partial<Record<string, ReceiptFieldValue>> = {},
  timezone = "Asia/Kolkata",
): Promise<Record<string, ReceiptFieldValue>> {
  const values: Record<string, ReceiptFieldValue> = Object.fromEntries(
    Object.entries(initial).filter((entry): entry is [string, ReceiptFieldValue] => entry[1] !== undefined),
  );
  for (const field of fields) values[field.key] = await askField(conversation, ctx, field, timezone);
  return values;
}
