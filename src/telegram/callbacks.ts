import { Composer, InputFile } from "grammy";
import type { BotDependencies } from "./dependencies.js";
import type { AppContext } from "./context.js";
import { BotContext, CONVERSATIONS, GroupContext } from "./context.js";
import {
  draftKeyboard, fieldPickerKeyboard, fieldSettingsKeyboard, formatDraft,
  escapeHtml, settingsKeyboard, settingsText,
  formatStatus, reorderSettingsKeyboard, reorderSettingsText, statusKeyboard,
} from "./presentation.js";
import { receiptPayload } from "../integrations/qr.js";
import { SchemaInputError } from "../services/mandirdesk.js";

async function group(ctx: AppContext, deps: BotDependencies): Promise<GroupContext | undefined> {
  const view = BotContext.from(ctx, deps);
  return view instanceof GroupContext ? view : undefined;
}

async function replaceConversation(ctx: AppContext, name: typeof CONVERSATIONS[number], ...args: unknown[]): Promise<void> {
  for (const id of CONVERSATIONS) await ctx.conversation.exit(id);
  await ctx.conversation.enter(name, ...args);
}

async function disableDraftKeyboards(ctx: AppContext, draft: { interactiveMessageIds?: number[] }): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  await Promise.all((draft.interactiveMessageIds ?? []).map((messageId) =>
    ctx.api.editMessageReplyMarkup(chatId, messageId, { reply_markup: { inline_keyboard: [] } }).catch(() => undefined),
  ));
}

export const staleConversationSkip = /^(?:date_skip|skip_field:[^:]+|field_choice:[^:]+:skip)$/;

async function dismissStaleConversationSkip(ctx: AppContext): Promise<void> {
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

export function callbacks(deps: BotDependencies): Composer<AppContext> {
  const composer = new Composer<AppContext>();

  composer.callbackQuery(/^menu:(register|reconnect|adddetails|addphoto|status|query|settings|disconnect)$/, async (ctx) => {
    const view = await group(ctx, deps);
    if (!view) return ctx.answerCallbackQuery({ text: "Not available." });
    await ctx.answerCallbackQuery();
    switch (ctx.match[1]) {
      case "register": return view.register();
      case "reconnect": return view.reconnect();
      case "adddetails": return view.addDetails();
      case "addphoto": return view.addPhoto();
      case "status": return view.status();
      case "query": return view.query("");
      case "settings": return view.settings();
      case "disconnect": return view.disconnect();
    }
  });

  composer.callbackQuery(/^draft_edit:(.+)$/, async (ctx) => {
    const draft = await deps.drafts.find(ctx.match[1] ?? "");
    const view = await group(ctx, deps);
    if (!draft || !view || !(await view.canManage(draft))) return ctx.answerCallbackQuery({ text: "Not available." });
    const missing = draft.schema.fields.filter((field) =>
      field.active && (draft.data.values[field.key] === undefined || (field.required && draft.data.values[field.key] === "")),
    );
    if (missing.length > 0) {
      await disableDraftKeyboards(ctx, draft);
      await ctx.answerCallbackQuery();
      return replaceConversation(ctx, "completeDraft", draft.id);
    }
    await ctx.editMessageText("Choose a field to edit:", { reply_markup: fieldPickerKeyboard(draft) });
    await ctx.answerCallbackQuery();
  });

  composer.callbackQuery(/^draft_field:([^:]+):(\d+)$/, async (ctx) => {
    const draft = await deps.drafts.find(ctx.match[1] ?? "");
    const view = await group(ctx, deps);
    const field = draft?.schema.fields.filter((item) => item.active).sort((a, b) => a.displayOrder - b.displayOrder)[Number(ctx.match[2])];
    if (!draft || !field || !view || !(await view.canManage(draft))) return ctx.answerCallbackQuery({ text: "Not available." });
    await disableDraftKeyboards(ctx, draft);
    await ctx.answerCallbackQuery();
    await replaceConversation(ctx, "editField", draft.id, field.key);
  });

  composer.callbackQuery(/^draft_mode:(.+)$/, async (ctx) => {
    const draft = await deps.drafts.find(ctx.match[1] ?? "");
    const view = await group(ctx, deps);
    if (!draft || !view || !(await view.canManage(draft))) return ctx.answerCallbackQuery({ text: "Not available." });
    const updated = await deps.receiptService.togglePaymentMode(draft.id);
    if (!updated) return ctx.answerCallbackQuery({ text: "Not available." });
    await ctx.editMessageText(formatDraft(updated), { parse_mode: "HTML", reply_markup: draftKeyboard(updated) });
    await ctx.answerCallbackQuery({ text: `Payment mode: ${updated.data.values.paymentMode}` });
  });

  composer.callbackQuery(/^draft_discard:(.+)$/, async (ctx) => {
    const draft = await deps.drafts.find(ctx.match[1] ?? "");
    const view = await group(ctx, deps);
    if (!draft || !view || !(await view.canManage(draft))) return ctx.answerCallbackQuery({ text: "Not available." });
    await deps.receiptService.discard(draft.id);
    await disableDraftKeyboards(ctx, draft);
    await ctx.editMessageText("🗑 Receipt discarded.");
    await ctx.answerCallbackQuery();
  });

  composer.callbackQuery(/^draft_confirm:(.+)$/, async (ctx) => {
    const draft = await deps.drafts.find(ctx.match[1] ?? "");
    const view = await group(ctx, deps);
    if (!draft || !view || !(await view.canManage(draft))) return ctx.answerCallbackQuery({ text: "Not available." });
    const temple = await deps.temples.findById(draft.templeId);
    if (!temple) return ctx.answerCallbackQuery({ text: "Temple not found." });
    await ctx.answerCallbackQuery({ text: "Saving…" });
    try {
      const receipt = await deps.receiptService.confirm(draft.id, temple);
      await disableDraftKeyboards(ctx, draft);
      await ctx.editMessageText(`✅ Saved receipt ${receipt.code}.`);
      try {
        const payload = receiptPayload(temple.id, receipt.code);
        const image = await deps.qr.create(payload);
        await ctx.replyWithPhoto(new InputFile(image, `receipt-${receipt.code}.png`), {
          caption: `Scan to view receipt ${receipt.code}`,
          reply_markup: { inline_keyboard: [[{ text: "Regenerate QR", callback_data: `receipt_qr:${temple.id}:${receipt.code}` }]] },
        });
      } catch {
        await ctx.reply("Receipt saved, but QR generation failed.", {
          reply_markup: { inline_keyboard: [[{ text: "Retry QR", callback_data: `receipt_qr:${temple.id}:${receipt.code}` }]] },
        });
      }
    } catch (error) {
      console.error("Receipt confirmation failed", error instanceof Error ? error.message : "unknown error");
      const message = error instanceof Error && error.message.startsWith("Missing required fields:")
        ? error.message
        : "Could not save the receipt. Please try again.";
      await ctx.reply(message);
    }
  });

  composer.callbackQuery(/^receipt_qr:([^:]+):([^:]+)$/, async (ctx) => {
    const receipt = await deps.receipts.find(ctx.match[1] ?? "", ctx.match[2] ?? "");
    const view = await group(ctx, deps);
    if (!receipt || !view || (receipt.createdByUserId !== view.userId && !(await view.isGroupAdmin()))) return ctx.answerCallbackQuery({ text: "Not available." });
    const image = await deps.qr.create(receiptPayload(receipt.templeId, receipt.code));
    await ctx.replyWithPhoto(new InputFile(image, `receipt-${receipt.code}.png`), { caption: `Scan to view receipt ${receipt.code}` });
    await ctx.answerCallbackQuery();
  });

  composer.callbackQuery(/^status_day:(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple) return ctx.answerCallbackQuery({ text: "Status is not available." });
    try {
      const report = await deps.statusService.report(temple.id, ctx.match[1]);
      await ctx.editMessageText(formatStatus(report), {
        parse_mode: "HTML",
        reply_markup: statusKeyboard(report.days),
      });
      await ctx.answerCallbackQuery();
    } catch {
      await ctx.answerCallbackQuery({ text: "That date is not available." });
    }
  });

  // Active conversations consume their current Skip callback before this
  // middleware runs. Any matching callback that reaches here is stale.
  composer.callbackQuery(staleConversationSkip, dismissStaleConversationSkip);

  composer.callbackQuery("settings_add", async (ctx) => {
    const view = await group(ctx, deps);
    if (!view || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    await ctx.answerCallbackQuery();
    await replaceConversation(ctx, "addSchemaField");
  });

  composer.callbackQuery("settings_reorder", async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    const configured = deps.groupFields.withResolvedSchema(temple);
    await ctx.editMessageText(reorderSettingsText(configured), {
      parse_mode: "HTML", reply_markup: reorderSettingsKeyboard(configured),
    });
    await ctx.answerCallbackQuery();
  });

  composer.callbackQuery("settings_order_noop", (ctx) => ctx.answerCallbackQuery());

  composer.callbackQuery(/^settings_move:(up|down):(.+)$/, async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    await ctx.answerCallbackQuery({ text: "Updating order…" });
    try {
      await deps.schemaService.move(temple, ctx.match[2] ?? "", ctx.match[1] === "up" ? -1 : 1);
      const configured = deps.groupFields.withResolvedSchema(temple);
      await ctx.editMessageText(reorderSettingsText(configured), {
        parse_mode: "HTML", reply_markup: reorderSettingsKeyboard(configured),
      });
    } catch (error) {
      console.error("Schema field reorder failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply("Could not change the question order. Please try again.");
    }
  });

  composer.callbackQuery(/^settings_field:(\d+)$/, async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    const field = deps.groupFields.all(temple)[Number(ctx.match[1])];
    if (!field) return ctx.answerCallbackQuery({ text: "Field not found." });
    const choices = field.type === "choice" ? `\nOptions: ${field.choices?.map(escapeHtml).join(" → ") || "None"}` : "";
    await ctx.editMessageText(`<b>${escapeHtml(field.label)}</b>\nType: ${escapeHtml(field.type)}\n${field.required ? "Required" : "Optional"}\n${field.active ? "Active" : "Inactive"}${choices}\nOCR: ${escapeHtml(field.ocrHint)}`, {
      parse_mode: "HTML", reply_markup: fieldSettingsKeyboard(field, deps.groupFields.isCustomField(field.key)),
    });
    await ctx.answerCallbackQuery();
  });

  composer.callbackQuery(/^settings_action:(rename|hint|choices|type|required|active|delete):(.+)$/, async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    const action = ctx.match[1] as "rename" | "hint" | "choices" | "type" | "required" | "active" | "delete";
    const key = ctx.match[2] ?? "";
    await ctx.answerCallbackQuery();
    if (action === "rename" || action === "hint" || action === "choices" || action === "type") {
      await ctx.deleteMessage().catch(() => undefined);
      return replaceConversation(ctx, "editSchemaField", action, key);
    }
    if (action === "delete") {
      const field = deps.groupFields.all(temple).find((candidate) => candidate.key === key);
      if (!field || !deps.groupFields.isCustomField(key)) return ctx.reply("Only custom fields can be deleted.");
      return ctx.editMessageText(`Delete <b>${escapeHtml(field.label)}</b>? Existing spreadsheet data and its column will be kept.`, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[
          { text: "Delete", callback_data: `settings_delete:${key}` },
          { text: "Cancel", callback_data: "settings_back" },
        ]] },
      });
    }
    try {
      if (action === "required") await deps.schemaService.toggleRequired(temple, key);
      if (action === "active") await deps.schemaService.toggleActive(temple, key);
      const configured = deps.groupFields.withResolvedSchema(temple);
      await ctx.editMessageText(settingsText(configured), { parse_mode: "HTML", reply_markup: settingsKeyboard(configured) });
    } catch (error) {
      console.error("Schema field update failed", error instanceof Error ? error.message : "unknown error");
      const message = error instanceof SchemaInputError ? error.message : "Could not update the field. Please try again.";
      await ctx.reply(message);
    }
  });

  composer.callbackQuery(/^settings_delete:(.+)$/, async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    try {
      await deps.schemaService.deleteCustomField(temple, ctx.match[1] ?? "");
      const configured = deps.groupFields.withResolvedSchema(temple);
      await ctx.editMessageText(settingsText(configured), { parse_mode: "HTML", reply_markup: settingsKeyboard(configured) });
      await ctx.answerCallbackQuery({ text: "Field deleted; Sheet data kept." });
    } catch (error) {
      console.error("Schema field deletion failed", error instanceof Error ? error.message : "unknown error");
      await ctx.answerCallbackQuery({
        text: error instanceof SchemaInputError ? error.message : "Could not delete the field. Please try again.",
      });
    }
  });

  composer.callbackQuery("settings_back", async (ctx) => {
    const view = await group(ctx, deps);
    const temple = await view?.temple();
    if (!view || !temple || !(await view.isGroupAdmin())) return ctx.answerCallbackQuery({ text: "Admins only." });
    const configured = deps.groupFields.withResolvedSchema(temple);
    await ctx.editMessageText(settingsText(configured), { parse_mode: "HTML", reply_markup: settingsKeyboard(configured) });
    await ctx.answerCallbackQuery();
  });
  return composer;
}
