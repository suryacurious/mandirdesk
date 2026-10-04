import type { Context } from "grammy";
import type { AppDependencies } from "../../../dependencies";
import { FieldInputError } from "../../../features/settings/field-settings";
import { askFieldType } from "../field-input";
import { askText, type ConversationHandle } from "../guided-input";
import { escapeHtml, sheetOperationFailure } from "../messages";

export function addSettingsFieldFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context): Promise<void> => {
    const label = await askText(conversation, ctx, "Field label:");
    const type = await askFieldType(conversation, ctx);
    const hint = await askText(conversation, ctx, "Describe what OCR should look for:");
    const requiredText = await askText(conversation, ctx, "Required? Reply yes or no.", (value) => /^(yes|no)$/i.test(value));
    const choices = type === "choice" ? (await askText(conversation, ctx, "Comma-separated unique choices in the order they should appear:")).split(",") : undefined;
    try {
      await conversation.external(async () => {
        const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
        if (!temple) throw new Error("Temple not found");
        await deps.fieldSettings.addField(temple, { label, type, ocrHint: hint, required: /^yes$/i.test(requiredText), ...(choices ? { choices } : {}) });
      });
      await ctx.reply(`✅ ${escapeHtml(label)} added.`, { parse_mode: "HTML" });
    } catch (error) {
      console.error("Schema field creation failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply(error instanceof FieldInputError ? error.message : sheetOperationFailure(error, "Could not add the field. Please try again."));
    }
  };
}

export function editSettingsFieldFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context, action: "rename" | "hint" | "choices" | "type", key: string): Promise<void> => {
    if (action === "type") {
      const type = await askFieldType(conversation, ctx);
      const choices = type === "choice" ? (await askText(conversation, ctx, "Comma-separated unique choices in the order they should appear:")).split(",") : undefined;
      try {
        await conversation.external(async () => {
          const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
          if (!temple) throw new Error("Temple not found");
          await deps.fieldSettings.changeType(temple, key, type, choices);
        });
        await ctx.reply("✅ Field type updated.");
      } catch (error) {
        console.error("Schema field type edit failed", error instanceof Error ? error.message : "unknown error");
        await ctx.reply(error instanceof FieldInputError ? error.message : sheetOperationFailure(error, "Could not update the field. Please try again."));
      }
      return;
    }
    const prompt = action === "rename" ? "New field label:" : action === "hint" ? "New OCR instruction:" : "Comma-separated unique choices in the order they should appear:";
    const value = await askText(conversation, ctx, prompt);
    try {
      await conversation.external(async () => {
        const temple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
        if (!temple) throw new Error("Temple not found");
        if (action === "rename") await deps.fieldSettings.rename(temple, key, value);
        else if (action === "hint") await deps.fieldSettings.changeHint(temple, key, value);
        else await deps.fieldSettings.changeChoices(temple, key, value.split(","));
      });
      await ctx.reply("✅ Field updated.");
    } catch (error) {
      console.error("Schema field edit failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply(error instanceof FieldInputError ? error.message : sheetOperationFailure(error, "Could not update the field. Please try again."));
    }
  };
}
