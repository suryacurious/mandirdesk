import { InlineKeyboard, type Context, type MiddlewareFn } from "grammy";
import { createConversation, type Conversation, type ConversationFlavor } from "@grammyjs/conversations";
import type { BotDependencies } from "./dependencies.js";
import type { ReceiptFieldDefinition, ReceiptFieldType, ReceiptFieldValue } from "../types/receipt.js";
import { activeFields, normalizeFieldValue } from "../types/receipt-fields.js";
import { draftKeyboard, escapeHtml, formatDraft } from "./presentation.js";
import { syncTempleCommands } from "./menus.js";

type ConversationContext = Context;
type Handle = Conversation<Context, ConversationContext>;

function forceReplyOptions(ctx: Context) {
  const messageId = ctx.msg?.message_id;
  return {
    reply_markup: { force_reply: true as const, selective: true },
    ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
  };
}

function threadedText(ctx: Context, promptId: number, userId: number): boolean {
  return ctx.from?.id === userId && typeof ctx.msg?.text === "string" && ctx.msg.reply_to_message?.message_id === promptId;
}

async function askText(conversation: Handle, ctx: Context, prompt: string, validate: (value: string) => boolean = (value) => value.length > 0): Promise<string> {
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

async function askField(conversation: Handle, ctx: Context, field: ReceiptFieldDefinition): Promise<ReceiptFieldValue> {
  while (true) {
    const suffix = field.required ? "" : " (optional)";
    const prompt = await ctx.reply(`Send ${field.label}${suffix}:`, forceReplyOptions(ctx));
    let skipMessageId: number | undefined;
    if (!field.required) {
      const skip = await ctx.reply(`Skip ${field.label}?`, { reply_markup: new InlineKeyboard().text("Skip", `skip_field:${field.key}`) });
      skipMessageId = skip.message_id;
    }
    const answer = await conversation.waitUntil((candidate) => {
      const text = threadedText(candidate, prompt.message_id, ctx.from?.id ?? 0);
      const skip = candidate.from?.id === ctx.from?.id && candidate.callbackQuery?.data === `skip_field:${field.key}`;
      return text || skip;
    }, { otherwise: () => conversation.skip({ next: true }) });
    if (answer.callbackQuery?.data) {
      await answer.answerCallbackQuery();
      if (skipMessageId) await answer.api.editMessageText(ctx.chat?.id ?? 0, skipMessageId, `${field.label}: skipped`).catch(() => undefined);
      return "";
    }
    const value = normalizeFieldValue(field, answer.msg?.text ?? "");
    if (value !== undefined) return value;
    await answer.reply(field.type === "money" ? "Enter a positive amount." : `Enter one of: ${field.choices?.join(", ") ?? "a valid value"}.`);
    ctx = answer;
  }
}

function review(ctx: Context, draft: Awaited<ReturnType<BotDependencies["receiptService"]["startDraft"]>>): Promise<unknown> {
  return ctx.reply(formatDraft(draft), { parse_mode: "HTML", reply_markup: draftKeyboard(draft) });
}

function registrationConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const name = await askText(conversation, ctx, "Send the temple name:");
    const email = await askText(conversation, ctx, "Send the Google email that should receive edit access:", (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
    try {
      const temple = await conversation.external(() => deps.templeService.register(String(ctx.chat?.id ?? ""), String(ctx.from?.id ?? ""), name, email));
      await syncTempleCommands(ctx.api, temple.groupChatId);
      await ctx.reply(`✅ ${temple.name} is registered.\n\nThe ledger was created and shared with ${email}.`);
    } catch {
      await ctx.reply("Registration failed while creating or sharing the ledger. Run /register to retry.");
    }
  };
}

function detailsConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const groupChatId = String(ctx.chat?.id ?? "");
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(groupChatId));
    if (!temple) return;
    const values: Record<string, ReceiptFieldValue> = {};
    let current = ctx;
    for (const field of activeFields(temple.schema)) {
      values[field.key] = await askField(conversation, current, field);
    }
    const draft = await conversation.external(async () => {
      const freshTemple = await deps.temples.findByGroupChatId(groupChatId);
      if (!freshTemple) throw new Error("Temple not found");
      return deps.receiptService.startDraft(freshTemple, String(ctx.from?.id ?? ""), values);
    });
    await review(current, draft);
  };
}

function photoConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const prompt = await ctx.reply("Send the receipt photo as a reply to this message:", forceReplyOptions(ctx));
    const photoCtx = await conversation.waitUntil(
      (candidate) => candidate.from?.id === ctx.from?.id && Boolean(candidate.msg?.photo) && candidate.msg?.reply_to_message?.message_id === prompt.message_id,
      { otherwise: () => conversation.skip({ next: true }) },
    );
    const best = photoCtx.msg?.photo?.at(-1);
    if (!best) return;
    await photoCtx.reply("Reading receipt…");
    const file = await photoCtx.api.getFile(best.file_id);
    const values = await conversation.external(async () => {
      const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
      if (!temple || !file.file_path) return {};
      const response = await fetch(`https://api.telegram.org/file/bot${deps.config.telegram.botToken}/${file.file_path}`);
      if (!response.ok) return {};
      const image = Buffer.from(await response.arrayBuffer());
      return deps.receiptReader.read(image, "image/jpeg", activeFields(temple.schema));
    });
    const draft = await conversation.external(async () => {
      const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
      if (!temple) throw new Error("Temple not found");
      return deps.receiptService.startDraft(temple, String(ctx.from?.id ?? ""), values);
    });
    await review(photoCtx, draft);
  };
}

function editFieldConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context, draftId: string, key: string): Promise<void> => {
    const draft = await conversation.external(() => deps.drafts.find(draftId));
    const field = draft?.schema.fields.find((candidate) => candidate.key === key);
    if (!draft || !field) return;
    const value = await askField(conversation, ctx, { ...field, required: true });
    const updated = await conversation.external(() => deps.receiptService.setValue(draftId, key, value));
    if (updated) await review(ctx, updated);
  };
}

function addSchemaFieldConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const label = await askText(conversation, ctx, "Field label:");
    const type = (await askText(conversation, ctx, "Field type: text, date, money, or choice", (value) => ["text", "date", "money", "choice"].includes(value.toLowerCase()))).toLowerCase() as ReceiptFieldType;
    const hint = await askText(conversation, ctx, "Describe what OCR should look for:");
    const requiredText = await askText(conversation, ctx, "Required? Reply yes or no.", (value) => /^(yes|no)$/i.test(value));
    const choices = type === "choice" ? (await askText(conversation, ctx, "Comma-separated choices:")).split(",").map((value) => value.trim()).filter(Boolean) : undefined;
    await conversation.external(async () => {
      const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
      if (!temple) throw new Error("Temple not found");
      await deps.schemaService.addField(temple, { label, type, ocrHint: hint, required: /^yes$/i.test(requiredText), ...(choices ? { choices } : {}) });
    });
    await ctx.reply(`✅ ${escapeHtml(label)} added.`, { parse_mode: "HTML" });
  };
}

function editSchemaFieldConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context, action: "rename" | "hint", key: string): Promise<void> => {
    const value = await askText(conversation, ctx, action === "rename" ? "New field label:" : "New OCR instruction:");
    await conversation.external(async () => {
      const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
      if (!temple) throw new Error("Temple not found");
      if (action === "rename") await deps.schemaService.rename(temple, key, value);
      else await deps.schemaService.changeHint(temple, key, value);
    });
    await ctx.reply("✅ Field updated.");
  };
}

export function conversationMiddleware(deps: BotDependencies): MiddlewareFn<ConversationFlavor<Context>>[] {
  return [
    createConversation(registrationConversation(deps), { id: "register", parallel: true }),
    createConversation(detailsConversation(deps), { id: "details", parallel: true }),
    createConversation(photoConversation(deps), { id: "photo", parallel: true }),
    createConversation(editFieldConversation(deps), { id: "editField", parallel: true }),
    createConversation(addSchemaFieldConversation(deps), { id: "addSchemaField", parallel: true }),
    createConversation(editSchemaFieldConversation(deps), { id: "editSchemaField", parallel: true }),
  ];
}
