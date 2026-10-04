import type { Receipt, ReceiptDraft, StatusReport, Temple } from "../../types/receipt";
import { activeFields, missingRequiredFields } from "../../types/receipt-fields";
import { GoogleAuthorizationRequiredError } from "../../types/integrations";

export function escapeHtml(value: unknown): string {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function sheetOperationFailure(error: unknown, fallback: string): string {
  return error instanceof GoogleAuthorizationRequiredError
    ? "Google authorization has expired. Ask a group administrator to run /reconnect."
    : fallback;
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

export function formatReceipt(temple: Temple, receipt: Receipt): string {
  const lines = activeFields(receipt.schema)
    .filter((field) => receipt.data.values[field.key] !== undefined && receipt.data.values[field.key] !== "")
    .map((field) => `<b>${escapeHtml(field.label)}:</b> ${escapeHtml(receipt.data.values[field.key])}`);
  return `🙏 <b>${escapeHtml(temple.name)}</b>\n\n${lines.join("\n")}\n\nReceipt code: <code>${escapeHtml(receipt.code)}</code>`;
}

function inr(value: number): string {
  const absolute = Math.abs(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return `${value < 0 ? "-" : ""}₹${absolute}`;
}

function statusTotals(totals: StatusReport["selected"]["totals"], totalLabel = "Total"): string {
  return `Income: <b>${inr(totals.incomeTotal)}</b>\nExpenses: <b>${inr(totals.expenseTotal)}</b>\n${totalLabel}: <b>${inr(totals.grandTotal)}</b>\n\nCash: <b>${inr(totals.totalCash)}</b>\nUPI: <b>${inr(totals.totalUpi)}</b>`;
}

export function dateLabel(date: string, style: "short" | "long"): string {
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
  return `<b>Collections · ${escapeHtml(dateLabel(report.selected.date, "long"))}</b>\n\n${statusTotals(report.selected.totals)}\n\n<b>Last 7 days</b>\n<pre>${escapeHtml(graph)}</pre>${statusTotals(report.periodTotal, "7-day total")}\n\n<b>All time</b>\n${statusTotals(report.allTimeTotal)}`;
}

export function settingsText(temple: Temple): string {
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder)
    .map((field, index) => `${index + 1}. ${field.active ? "✅" : "⏸"} ${escapeHtml(field.label)} · ${field.type} · ${field.required ? "required" : "optional"}`);
  return `<b>${escapeHtml(temple.name)} settings</b>\n\nSheet: <code>${escapeHtml(temple.sheetId)}</code>\nSchema v${temple.schema.version}\n\n${fields.join("\n")}`;
}

export function reorderSettingsText(temple: Temple): string {
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder)
    .map((field, index) => `${index + 1}. ${field.active ? "✅" : "⏸"} ${escapeHtml(field.label)}`);
  return `<b>Question order</b>\n\nGuided entry and OCR use this order. Inactive fields stay here but are not asked.\n\n${fields.join("\n")}`;
}
