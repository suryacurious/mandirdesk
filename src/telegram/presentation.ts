import { InlineKeyboard } from "grammy";
import type { Receipt, ReceiptDraft, ReceiptFieldDefinition, Temple } from "../types/receipt.js";
import { activeFields, missingRequiredFields } from "../types/receipt-fields.js";

export function escapeHtml(value: unknown): string {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatDraft(draft: ReceiptDraft): string {
  const lines = activeFields(draft.schema).map((field) => {
    const value = draft.data.values[field.key];
    const shown = value === undefined || value === "" ? "⚠️ Missing" : escapeHtml(value);
    return `<b>${escapeHtml(field.label)}:</b> ${shown}`;
  });
  const missing = missingRequiredFields(draft.schema, draft.data.values);
  return `<b>Receipt review</b>\n\n${lines.join("\n")}${missing.length ? `\n\n⚠️ Required: ${missing.map((field) => escapeHtml(field.label)).join(", ")}` : ""}`;
}

export function draftKeyboard(draft: ReceiptDraft): InlineKeyboard {
  const complete = missingRequiredFields(draft.schema, draft.data.values).length === 0;
  const hasUnanswered = activeFields(draft.schema).some((field) => draft.data.values[field.key] === undefined);
  const keyboard = new InlineKeyboard()
    .text(hasUnanswered ? "🧩 Complete missing" : "✏️ Edit field", `draft_edit:${draft.id}`)
    .text("💵 Cash ↔ UPI", `draft_mode:${draft.id}`).row();
  if (complete) keyboard.text("✅ Confirm", `draft_confirm:${draft.id}`);
  else keyboard.text("🧩 Complete required", `draft_edit:${draft.id}`);
  return keyboard.text("🗑 Discard", `draft_discard:${draft.id}`);
}

export function fieldPickerKeyboard(draft: ReceiptDraft): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  activeFields(draft.schema).forEach((field, index) => {
    keyboard.text(field.label, `draft_field:${draft.id}:${index}`);
    if (index % 2 === 1) keyboard.row();
  });
  return keyboard;
}

export function formatReceipt(temple: Temple, receipt: Receipt): string {
  const lines = activeFields(receipt.schema)
    .filter((field) => receipt.data.values[field.key] !== undefined && receipt.data.values[field.key] !== "")
    .map((field) => `<b>${escapeHtml(field.label)}:</b> ${escapeHtml(receipt.data.values[field.key])}`);
  return `🙏 <b>${escapeHtml(temple.name)}</b>\n\n${lines.join("\n")}\n\nReceipt code: <code>${escapeHtml(receipt.code)}</code>`;
}

export function settingsText(temple: Temple): string {
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder)
    .map((field) => `${field.active ? "✅" : "⏸"} ${escapeHtml(field.label)} · ${field.type} · ${field.required ? "required" : "optional"}`);
  return `<b>${escapeHtml(temple.name)} settings</b>\n\nSheet: <code>${escapeHtml(temple.sheetId)}</code>\nSchema v${temple.schema.version}\n\n${fields.join("\n")}`;
}

export function settingsKeyboard(temple: Temple): InlineKeyboard {
  const keyboard = new InlineKeyboard().text("➕ Add field", "settings_add").row();
  [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder).forEach((field, index) => {
    keyboard.text(`⚙️ ${field.label}`, `settings_field:${index}`).row();
  });
  return keyboard;
}

export function fieldSettingsKeyboard(field: ReceiptFieldDefinition): InlineKeyboard {
  return new InlineKeyboard()
    .text("Rename", `settings_action:rename:${field.key}`)
    .text("OCR hint", `settings_action:hint:${field.key}`).row()
    .text(field.required ? "Make optional" : "Make required", `settings_action:required:${field.key}`)
    .text(field.active ? "Deactivate" : "Activate", `settings_action:active:${field.key}`).row()
    .text("⬆️", `settings_action:up:${field.key}`)
    .text("⬇️", `settings_action:down:${field.key}`)
    .text("Back", "settings_back");
}
