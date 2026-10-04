import { InlineKeyboard, type Context, type MiddlewareFn } from "grammy";
import { createConversation, type Conversation, type ConversationFlavor } from "@grammyjs/conversations";
import type { BotDependencies } from "./dependencies.js";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../types/receipt.js";
import { activeFields, normalizeFieldValue } from "../types/receipt-fields.js";
import { draftKeyboard, escapeHtml, formatDraft, googleAuthorizationKeyboard, queryAnswerForTelegram } from "./presentation.js";
import { SchemaInputError } from "../services/mandirdesk.js";

type ConversationContext = Context;
type Handle = Conversation<Context, ConversationContext>;

function telegramDisplayName(ctx: Context): string {
  const name = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(" ").trim();
  return name || (ctx.from?.username ? `@${ctx.from.username}` : `Telegram user ${ctx.from?.id ?? ""}`);
}

export function isSingleEmail(value: string): boolean {
  return /^[^\s,@]+@[^\s,@]+\.[^\s,@.]+$/.test(value);
}

function forceReplyOptions(ctx: Context) {
  const messageId = ctx.msg?.message_id;
  return {
    reply_markup: { force_reply: true as const, selective: !ctx.callbackQuery },
    ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
  };
}

function threadedText(ctx: Context, promptId: number, userId: number): boolean {
  return ctx.from?.id === userId && typeof ctx.msg?.text === "string" && ctx.msg.reply_to_message?.message_id === promptId;
}

interface CalendarMonth { year: number; month: number }

function zonedToday(timezone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day") };
}

function shiftMonth({ year, month }: CalendarMonth, difference: number): CalendarMonth {
  const shifted = new Date(Date.UTC(year, month - 1 + difference, 1));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

export function datePickerKeyboard(year: number, month: number, optional: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const previous = shiftMonth({ year, month }, -1);
  const next = shiftMonth({ year, month }, 1);
  const label = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
  keyboard
    .text("‹", `date_nav:${previous.year}-${String(previous.month).padStart(2, "0")}`)
    .text(label, "date_noop")
    .text("›", `date_nav:${next.year}-${String(next.month).padStart(2, "0")}`).row();
  for (const day of ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]) keyboard.text(day, "date_noop");
  keyboard.row();
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let slot = 0; slot < firstWeekday + days; slot += 1) {
    if (slot < firstWeekday) keyboard.text(" ", "date_noop");
    else {
      const day = slot - firstWeekday + 1;
      const ymd = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      keyboard.text(String(day), `date_pick:${ymd}`);
    }
    if (slot % 7 === 6) keyboard.row();
  }
  if ((firstWeekday + days) % 7 !== 0) keyboard.row();
  keyboard.text("Today", "date_today");
  if (optional) keyboard.text("Skip", "date_skip");
  return keyboard;
}

async function askDate(conversation: Handle, ctx: Context, field: ReceiptFieldDefinition, timezone: string): Promise<ReceiptFieldValue> {
  const today = await conversation.external(() => zonedToday(timezone));
  let shown: CalendarMonth = { year: today.year, month: today.month };
  const messageId = ctx.msg?.message_id;
  const prompt = await ctx.reply(`Choose ${field.label}:`, {
    reply_markup: datePickerKeyboard(shown.year, shown.month, !field.required),
    ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
  });
  while (true) {
    const answer = await conversation.waitUntil((candidate) => {
      const data = candidate.callbackQuery?.data;
      return candidate.from?.id === ctx.from?.id
        && candidate.callbackQuery?.message?.message_id === prompt.message_id
        && typeof data === "string" && data.startsWith("date_");
    }, { otherwise: () => conversation.skip({ next: true }) });
    const data = answer.callbackQuery?.data ?? "";
    await answer.answerCallbackQuery();
    if (data === "date_noop") continue;
    if (data === "date_skip" && !field.required) {
      await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: skipped`);
      return "";
    }
    if (data === "date_today") {
      const value = `${String(today.day).padStart(2, "0")}/${String(today.month).padStart(2, "0")}/${today.year}`;
      await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: ${value}`);
      return value;
    }
    if (data.startsWith("date_nav:")) {
      const match = /^date_nav:(\d{4})-(\d{2})$/.exec(data);
      if (!match?.[1] || !match[2]) continue;
      shown = { year: Number(match[1]), month: Number(match[2]) };
      await answer.api.editMessageReplyMarkup(ctx.chat?.id ?? 0, prompt.message_id, {
        reply_markup: datePickerKeyboard(shown.year, shown.month, !field.required),
      });
      continue;
    }
    const selected = /^date_pick:(\d{4})-(\d{2})-(\d{2})$/.exec(data);
    if (!selected?.[1] || !selected[2] || !selected[3]) continue;
    const value = `${selected[3]}/${selected[2]}/${selected[1]}`;
    await answer.api.editMessageText(ctx.chat?.id ?? 0, prompt.message_id, `${field.label}: ${value}`);
    return value;
  }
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

async function askFieldType(conversation: Handle, ctx: Context): Promise<"text" | "date" | "number" | "choice"> {
  const keyboard = new InlineKeyboard()
    .text("Text", "schema_type:text").text("Date", "schema_type:date").row()
    .text("Number", "schema_type:number").text("Allowed options", "schema_type:choice");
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

async function askField(conversation: Handle, ctx: Context, field: ReceiptFieldDefinition, timezone: string): Promise<ReceiptFieldValue> {
  if (field.type === "date") return askDate(conversation, ctx, field, timezone);
  if (field.type === "choice" && field.choices?.length) {
    const keyboard = new InlineKeyboard();
    field.choices.forEach((choice, index) => keyboard.text(choice, `field_choice:${field.key}:${index}`));
    if (!field.required) keyboard.text("Skip", `field_choice:${field.key}:skip`);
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
      const skip = await ctx.reply(`Skip ${field.label}?`, { reply_markup: new InlineKeyboard().text("Skip", `skip_field:${field.key}`) });
      skipMessageId = skip.message_id;
    }
    const answer = await conversation.waitUntil((candidate) => {
      const text = threadedText(candidate, prompt.message_id, ctx.from?.id ?? 0);
      const skip = candidate.from?.id === ctx.from?.id
        && candidate.callbackQuery?.message?.message_id === skipMessageId
        && candidate.callbackQuery?.data === `skip_field:${field.key}`;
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
    await answer.reply(field.type === "number" ? "Enter a positive number." : `Enter one of: ${field.choices?.join(", ") ?? "a valid value"}.`);
    ctx = answer;
  }
}

async function collectMissingFields(
  conversation: Handle,
  ctx: Context,
  fields: ReceiptFieldDefinition[],
  initial: Partial<Record<string, ReceiptFieldValue>> = {},
  timezone = "Asia/Kolkata",
): Promise<Record<string, ReceiptFieldValue>> {
  const values: Record<string, ReceiptFieldValue> = Object.fromEntries(
    Object.entries(initial).filter((entry): entry is [string, ReceiptFieldValue] => entry[1] !== undefined),
  );
  for (const field of fields) {
    values[field.key] = await askField(conversation, ctx, field, timezone);
  }
  return values;
}

async function review(conversation: Handle, deps: BotDependencies, ctx: Context, draft: Awaited<ReturnType<BotDependencies["receiptService"]["startDraft"]>>): Promise<void> {
  const message = await ctx.reply(formatDraft(draft), { parse_mode: "HTML", reply_markup: draftKeyboard(draft) });
  await conversation.external(() => deps.receiptService.trackInteractiveMessage(draft.id, message.message_id));
}

function registrationConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const name = await askText(conversation, ctx, "Send the temple name:");
    const email = await askText(conversation, ctx, "Send one Google email that should receive edit access:", isSingleEmail);
    let temple;
    try {
      temple = await conversation.external(() => deps.templeService.register(String(ctx.chat?.id ?? ""), String(ctx.from?.id ?? ""), name, email));
    } catch (error) {
      console.error("Temple registration failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply("Registration failed while saving the group. Run /register to retry.");
      return;
    }
    try {
      await conversation.external(() => deps.commandMenu.syncGroup(temple.groupChatId, "locked"));
      await conversation.external(async () => {
        const administrators = await ctx.api.getChatAdministrators(ctx.chat?.id ?? 0);
        await Promise.all(administrators.map((member) =>
          deps.commandMenu.clearMemberOverride(temple.groupChatId, String(member.user.id)),
        ));
        await deps.commandMenu.clearMemberOverride(temple.groupChatId, String(ctx.from?.id ?? ""));
      });
    } catch (error) {
      console.error("Telegram command menu sync failed", error instanceof Error ? error.message : "unknown error");
    }
    const authorizationUrl = await conversation.external(() =>
      deps.googleLogin.authorizationUrl(temple, String(ctx.from?.id ?? "")),
    );
    await ctx.reply(`✅ ${temple.name} is registered for ${email}.\n\nAuthorize that exact Google account to create the ledger.`, {
      reply_markup: googleAuthorizationKeyboard(authorizationUrl),
    });
  };
}

function detailsConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const groupChatId = String(ctx.chat?.id ?? "");
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(groupChatId));
    if (!temple) return;
    const values = await collectMissingFields(conversation, ctx, deps.groupFields.active(temple), {}, deps.config.app.timezone);
    const draft = await conversation.external(async () => {
      const freshTemple = await deps.temples.findByGroupChatId(groupChatId);
      if (!freshTemple) throw new Error("Temple not found");
      return deps.receiptService.startDraft(freshTemple, String(ctx.from?.id ?? ""), telegramDisplayName(ctx), values);
    });
    await review(conversation, deps, ctx, draft);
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
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(String(ctx.chat?.id ?? "")));
    if (!temple) return;
    const values = await conversation.external(async () => {
      if (!file.file_path) return {};
      const response = await fetch(`https://api.telegram.org/file/bot${deps.config.telegram.botToken}/${file.file_path}`);
      if (!response.ok) return {};
      const image = Buffer.from(await response.arrayBuffer());
      return deps.receiptReader.read(image, "image/jpeg", deps.groupFields.active(temple));
    });
    const missing = deps.groupFields.active(temple).filter((field) => values[field.key] === undefined || values[field.key] === "");
    if (missing.length > 0) {
      await photoCtx.reply(`I couldn't read ${missing.map((field) => field.label).join(", ")}. I'll guide you through them now.`);
    }
    const completedValues = await collectMissingFields(conversation, photoCtx, missing, values, deps.config.app.timezone);
    const draft = await conversation.external(async () => {
      const freshTemple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
      if (!freshTemple) throw new Error("Temple not found");
      return deps.receiptService.startDraft(freshTemple, String(ctx.from?.id ?? ""), telegramDisplayName(ctx), completedValues);
    });
    await review(conversation, deps, photoCtx, draft);
  };
}

function queryConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const question = await askText(conversation, ctx, "Reply with your question about the receipt ledger:");
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(String(ctx.chat?.id ?? "")));
    if (!temple) {
      await ctx.reply("This group is not registered.");
      return;
    }
    await ctx.replyWithChatAction("typing").catch(() => undefined);
    try {
      const answer = await conversation.external(() => deps.queryService.answer(temple, question));
      const rendered = queryAnswerForTelegram(answer);
      await ctx.reply(rendered.html, { parse_mode: "HTML" }).catch(() => ctx.reply(rendered.plain));
    } catch (error) {
      console.error("Ledger query failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply("I couldn't query the ledger right now. Please try again.");
    }
  };
}

function completeDraftConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context, draftId: string): Promise<void> => {
    const draft = await conversation.external(() => deps.drafts.find(draftId));
    if (!draft) return;
    const missing = activeFields(draft.schema).filter((field) =>
      draft.data.values[field.key] === undefined || (field.required && draft.data.values[field.key] === ""),
    );
    if (missing.length === 0) return;
    const values = await collectMissingFields(conversation, ctx, missing, draft.data.values, deps.config.app.timezone);
    let updated = draft;
    for (const field of missing) {
      const next = await conversation.external(() => deps.receiptService.setValue(draft.id, field.key, values[field.key] ?? ""));
      if (next) updated = next;
    }
    await review(conversation, deps, ctx, updated);
  };
}

function editFieldConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context, draftId: string, key: string): Promise<void> => {
    const draft = await conversation.external(() => deps.drafts.find(draftId));
    const field = draft?.schema.fields.find((candidate) => candidate.key === key);
    if (!draft || !field) return;
    const value = await askField(conversation, ctx, { ...field, required: true }, deps.config.app.timezone);
    const updated = await conversation.external(() => deps.receiptService.setValue(draftId, key, value));
    if (updated) await review(conversation, deps, ctx, updated);
  };
}

function addSchemaFieldConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context): Promise<void> => {
    const label = await askText(conversation, ctx, "Field label:");
    const type = await askFieldType(conversation, ctx);
    const hint = await askText(conversation, ctx, "Describe what OCR should look for:");
    const requiredText = await askText(conversation, ctx, "Required? Reply yes or no.", (value) => /^(yes|no)$/i.test(value));
    const choices = type === "choice" ? (await askText(conversation, ctx, "Comma-separated unique choices in the order they should appear:")).split(",") : undefined;
    try {
      await conversation.external(async () => {
        const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
        if (!temple) throw new Error("Temple not found");
        await deps.schemaService.addField(temple, { label, type, ocrHint: hint, required: /^yes$/i.test(requiredText), ...(choices ? { choices } : {}) });
      });
      await ctx.reply(`✅ ${escapeHtml(label)} added.`, { parse_mode: "HTML" });
    } catch (error) {
      console.error("Schema field creation failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply(error instanceof SchemaInputError ? error.message : "Could not add the field. Please try again.");
    }
  };
}

function editSchemaFieldConversation(deps: BotDependencies) {
  return async (conversation: Handle, ctx: Context, action: "rename" | "hint" | "choices" | "type", key: string): Promise<void> => {
    if (action === "type") {
      const type = await askFieldType(conversation, ctx);
      const choices = type === "choice" ? (await askText(conversation, ctx, "Comma-separated unique choices in the order they should appear:")).split(",") : undefined;
      try {
        await conversation.external(async () => {
          const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
          if (!temple) throw new Error("Temple not found");
          await deps.schemaService.changeType(temple, key, type, choices);
        });
        await ctx.reply("✅ Field type updated.");
      } catch (error) {
        console.error("Schema field type edit failed", error instanceof Error ? error.message : "unknown error");
        await ctx.reply(error instanceof SchemaInputError ? error.message : "Could not update the field. Please try again.");
      }
      return;
    }
    const prompt = action === "rename" ? "New field label:" : action === "hint" ? "New OCR instruction:" : "Comma-separated unique choices in the order they should appear:";
    const value = await askText(conversation, ctx, prompt);
    try {
      await conversation.external(async () => {
        const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
        if (!temple) throw new Error("Temple not found");
        if (action === "rename") await deps.schemaService.rename(temple, key, value);
        else if (action === "hint") await deps.schemaService.changeHint(temple, key, value);
        else await deps.schemaService.changeChoices(temple, key, value.split(","));
      });
      await ctx.reply("✅ Field updated.");
    } catch (error) {
      console.error("Schema field edit failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply(error instanceof SchemaInputError ? error.message : "Could not update the field. Please try again.");
    }
  };
}

export function conversationMiddleware(deps: BotDependencies): MiddlewareFn<ConversationFlavor<Context>>[] {
  return [
    createConversation(registrationConversation(deps), { id: "register", parallel: true }),
    createConversation(detailsConversation(deps), { id: "details", parallel: true }),
    createConversation(photoConversation(deps), { id: "photo", parallel: true }),
    createConversation(queryConversation(deps), { id: "query", parallel: true }),
    createConversation(completeDraftConversation(deps), { id: "completeDraft", parallel: true }),
    createConversation(editFieldConversation(deps), { id: "editField", parallel: true }),
    createConversation(addSchemaFieldConversation(deps), { id: "addSchemaField", parallel: true }),
    createConversation(editSchemaFieldConversation(deps), { id: "editSchemaField", parallel: true }),
  ];
}
