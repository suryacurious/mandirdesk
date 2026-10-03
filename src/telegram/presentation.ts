import { InlineKeyboard } from "grammy";
import type { DailyTotals, Receipt, ReceiptDraft, ReceiptFieldDefinition, StatusReport, Temple } from "../types/receipt.js";
import { activeFields, missingRequiredFields } from "../types/receipt-fields.js";

export function escapeHtml(value: unknown): string {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function googleAuthorizationKeyboard(url: string): InlineKeyboard {
  return new InlineKeyboard().url("Authorize Google", url);
}

export type CommandPanelState = "unregistered" | "locked" | "connected";

export function commandPanelText(state: CommandPanelState, admin: boolean): string {
  if (state === "unregistered") return admin
    ? "This group is not registered. Use the button below to set it up."
    : "This group is not registered. Ask a group administrator to set it up.";
  if (state === "locked") return admin
    ? "Google authorization is required. Reconnect the configured administrator account."
    : "MandirDesk is locked until a group administrator reconnects Google.";
  return admin ? "Choose an action:" : "Choose an action:";
}

export function commandPanelKeyboard(state: CommandPanelState, admin: boolean): InlineKeyboard | undefined {
  const keyboard = new InlineKeyboard();
  if (state === "unregistered") return admin ? keyboard.text("Register", "menu:register") : undefined;
  if (state === "locked") return admin ? keyboard.text("Reconnect Google", "menu:reconnect") : undefined;
  keyboard
    .text("Add details", "menu:adddetails")
    .text("Add photo", "menu:addphoto").row()
    .text("Status", "menu:status")
    .text("Query", "menu:query");
  if (admin) keyboard.row().text("Settings", "menu:settings").text("Disconnect", "menu:disconnect");
  return keyboard;
}

export function queryAnswerForTelegram(answer: string): { html: string; plain: string } {
  const maximumLength = 3900;
  const shortened = answer.length <= maximumLength ? answer : `${answer.slice(0, maximumLength - 1)}…`;
  const plain = shortened
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"").replace(/&#(?:39|x27);/gi, "'");
  return { html: shortened, plain };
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
    .text("💳 Change payment", `draft_mode:${draft.id}`).row();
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

function inr(value: number): string { return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`; }

function dateLabel(date: string, style: "short" | "long"): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  return new Intl.DateTimeFormat("en-IN", style === "short"
    ? { day: "2-digit", month: "short", timeZone: "UTC" }
    : { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(value);
}

export function formatStatus(report: StatusReport): string {
  const maximum = Math.max(0, ...report.days.map((day) => day.totals.grandTotal));
  const graph = report.days.map((day) => {
    const filled = day.totals.grandTotal > 0 && maximum > 0
      ? Math.max(1, Math.round(day.totals.grandTotal / maximum * 10))
      : 0;
    return `${dateLabel(day.date, "short").padEnd(6)} ${"█".repeat(filled)}${"░".repeat(10 - filled)} ${inr(day.totals.grandTotal)}`;
  }).join("\n");
  return `<b>Collections · ${escapeHtml(dateLabel(report.selected.date, "long"))}</b>\n\nCash: <b>${inr(report.selected.totals.totalCash)}</b>\nUPI: <b>${inr(report.selected.totals.totalUpi)}</b>\nTotal: <b>${inr(report.selected.totals.grandTotal)}</b>\n\n<b>Last 7 days</b>\n<pre>${escapeHtml(graph)}</pre>7-day total: <b>${inr(report.periodTotal.grandTotal)}</b>\n\n<b>All time</b>\nCash: <b>${inr(report.allTimeTotal.totalCash)}</b>\nUPI: <b>${inr(report.allTimeTotal.totalUpi)}</b>\nTotal: <b>${inr(report.allTimeTotal.grandTotal)}</b>`;
}

export function statusKeyboard(days: DailyTotals[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  days.forEach((day, index) => {
    keyboard.text(dateLabel(day.date, "short"), `status_day:${day.date}`);
    if (index % 3 === 2) keyboard.row();
  });
  return keyboard;
}

export function settingsText(temple: Temple): string {
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder)
    .map((field, index) => `${index + 1}. ${field.active ? "✅" : "⏸"} ${escapeHtml(field.label)} · ${field.type} · ${field.required ? "required" : "optional"}`);
  return `<b>${escapeHtml(temple.name)} settings</b>\n\nSheet: <code>${escapeHtml(temple.sheetId)}</code>\nSchema v${temple.schema.version}\n\n${fields.join("\n")}`;
}

export function settingsKeyboard(temple: Temple): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text("➕ Add field", "settings_add")
    .text("↕️ Change question order", "settings_reorder").row();
  [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder).forEach((field, index) => {
    keyboard.text(`⚙️ ${index + 1}. ${field.label}`, `settings_field:${index}`).row();
  });
  return keyboard;
}

export function reorderSettingsText(temple: Temple): string {
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder)
    .map((field, index) => `${index + 1}. ${field.active ? "✅" : "⏸"} ${escapeHtml(field.label)}`);
  return `<b>Question order</b>\n\nGuided entry and OCR use this order. Inactive fields stay here but are not asked.\n\n${fields.join("\n")}`;
}

export function reorderSettingsKeyboard(temple: Temple): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder);
  fields.forEach((field, index) => {
    const label = field.label.length > 24 ? `${field.label.slice(0, 23)}…` : field.label;
    keyboard
      .text(index === 0 ? "·" : "⬆️", index === 0 ? "settings_order_noop" : `settings_move:up:${field.key}`)
      .text(`${index + 1}. ${label}`, "settings_order_noop")
      .text(index === fields.length - 1 ? "·" : "⬇️", index === fields.length - 1 ? "settings_order_noop" : `settings_move:down:${field.key}`)
      .row();
  });
  return keyboard.text("← Back to settings", "settings_back");
}

export function fieldSettingsKeyboard(field: ReceiptFieldDefinition, canDelete = false): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text("Rename", `settings_action:rename:${field.key}`)
    .text("OCR hint", `settings_action:hint:${field.key}`).row()
    .text("Change field type", `settings_action:type:${field.key}`).row()
    .text(
      field.required ? "Allow skip — make optional" : "Require answer — no skip",
      `settings_action:required:${field.key}`,
    ).row()
    .text(
      field.active ? "⏸ Disable field — stop asking" : "▶️ Enable field — ask again",
      `settings_action:active:${field.key}`,
    );
  if (field.type === "choice") keyboard.row().text("Edit options", `settings_action:choices:${field.key}`);
  if (canDelete) keyboard.row().text("🗑 Delete field", `settings_action:delete:${field.key}`);
  return keyboard.row().text("← Back to fields menu", "settings_back");
}
