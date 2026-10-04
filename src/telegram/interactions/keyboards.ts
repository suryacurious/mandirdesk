import { InlineKeyboard } from "grammy";
import type { DailyTotals, ReceiptDraft, ReceiptFieldDefinition, Temple } from "../../types/receipt";
import { activeFields, missingRequiredFields } from "../../types/receipt-fields";
import { buttonData } from "./button-data";
import { dateLabel, type CommandPanelState } from "./messages";

export function googleAuthorizationKeyboard(url: string): InlineKeyboard {
  return new InlineKeyboard().url("Authorize Google", url);
}

export function commandPanelKeyboard(state: CommandPanelState, admin: boolean): InlineKeyboard | undefined {
  const keyboard = new InlineKeyboard();
  if (state === "unregistered") return admin ? keyboard.text("Register", buttonData.menu("register")) : undefined;
  if (state === "locked") return admin ? keyboard.text("Reconnect Google", buttonData.menu("reconnect")) : undefined;
  keyboard
    .text("Add details", buttonData.menu("adddetails"))
    .text("Add photo", buttonData.menu("addphoto")).row()
    .text("Status", buttonData.menu("status"))
    .text("Query", buttonData.menu("query"));
  if (admin) keyboard.row().text("Settings", buttonData.menu("settings")).text("Disconnect", buttonData.menu("disconnect"));
  return keyboard;
}

export function draftKeyboard(draft: ReceiptDraft): InlineKeyboard {
  const complete = missingRequiredFields(draft.schema, draft.data.values).length === 0;
  const hasUnanswered = activeFields(draft.schema).some((field) => draft.data.values[field.key] === undefined);
  const keyboard = new InlineKeyboard()
    .text(hasUnanswered ? "🧩 Complete missing" : "✏️ Edit field", buttonData.draftEdit(draft.id))
    .text("💳 Change payment", buttonData.draftMode(draft.id)).row();
  if (complete) keyboard.text("✅ Confirm", buttonData.draftConfirm(draft.id));
  else keyboard.text("🧩 Complete required", buttonData.draftEdit(draft.id));
  return keyboard.text("🗑 Discard", buttonData.draftDiscard(draft.id));
}

export function fieldPickerKeyboard(draft: ReceiptDraft): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  activeFields(draft.schema).forEach((field, index) => {
    keyboard.text(field.label, buttonData.draftField(draft.id, index));
    if (index % 2 === 1) keyboard.row();
  });
  return keyboard;
}

export function statusKeyboard(days: DailyTotals[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  days.forEach((day, index) => {
    keyboard.text(dateLabel(day.date, "short"), buttonData.statusDay(day.date));
    if (index % 3 === 2) keyboard.row();
  });
  return keyboard;
}

export function settingsKeyboard(temple: Temple): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text("➕ Add field", buttonData.settingsAdd)
    .text("↕️ Change question order", buttonData.settingsReorder).row();
  [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder).forEach((field, index) => {
    keyboard.text(`⚙️ ${index + 1}. ${field.label}`, buttonData.settingsField(index)).row();
  });
  return keyboard;
}

export function reorderSettingsKeyboard(temple: Temple): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const fields = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder);
  fields.forEach((field, index) => {
    const label = field.label.length > 24 ? `${field.label.slice(0, 23)}…` : field.label;
    keyboard
      .text(index === 0 ? "·" : "⬆️", index === 0 ? buttonData.settingsOrderNoop : buttonData.settingsMove("up", field.key))
      .text(`${index + 1}. ${label}`, buttonData.settingsOrderNoop)
      .text(index === fields.length - 1 ? "·" : "⬇️", index === fields.length - 1 ? buttonData.settingsOrderNoop : buttonData.settingsMove("down", field.key))
      .row();
  });
  return keyboard.text("← Back to settings", buttonData.settingsBack);
}

export function fieldSettingsKeyboard(field: ReceiptFieldDefinition, canDelete = false): InlineKeyboard {
  const keyboard = new InlineKeyboard()
    .text("Rename", buttonData.settingsAction("rename", field.key))
    .text("OCR hint", buttonData.settingsAction("hint", field.key)).row()
    .text("Change field type", buttonData.settingsAction("type", field.key)).row()
    .text(
      field.required ? "Allow skip — make optional" : "Require answer — no skip",
      buttonData.settingsAction("required", field.key),
    ).row()
    .text(
      field.active ? "⏸ Disable field — stop asking" : "▶️ Enable field — ask again",
      buttonData.settingsAction("active", field.key),
    );
  if (field.type === "choice") keyboard.row().text("Edit options", buttonData.settingsAction("choices", field.key));
  if (canDelete) keyboard.row().text("🗑 Delete field", buttonData.settingsAction("delete", field.key));
  return keyboard.row().text("← Back to fields menu", buttonData.settingsBack);
}
