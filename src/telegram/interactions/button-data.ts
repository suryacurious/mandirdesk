export type MenuAction = "register" | "reconnect" | "adddetails" | "addphoto" | "status" | "query" | "settings" | "disconnect";
export type SettingsAction = "rename" | "hint" | "choices" | "type" | "required" | "active" | "delete";

/** The stable callback payload contract shared by keyboards, flows, and routes. */
export const buttonData = {
  menu: (action: MenuAction) => `menu:${action}`,
  draftEdit: (draftId: string) => `draft_edit:${draftId}`,
  draftField: (draftId: string, index: number) => `draft_field:${draftId}:${index}`,
  draftMode: (draftId: string) => `draft_mode:${draftId}`,
  draftDiscard: (draftId: string) => `draft_discard:${draftId}`,
  draftConfirm: (draftId: string) => `draft_confirm:${draftId}`,
  receiptQr: (templeId: string, receiptCode: string) => `receipt_qr:${templeId}:${receiptCode}`,
  statusDay: (date: string) => `status_day:${date}`,
  dateNavigate: (year: number, month: number) => `date_nav:${year}-${String(month).padStart(2, "0")}`,
  datePick: (date: string) => `date_pick:${date}`,
  dateNoop: "date_noop",
  dateToday: "date_today",
  dateSkip: "date_skip",
  fieldChoice: (fieldKey: string, choice: number | "skip") => `field_choice:${fieldKey}:${choice}`,
  skipField: (fieldKey: string) => `skip_field:${fieldKey}`,
  schemaType: (type: "text" | "date" | "number" | "choice") => `schema_type:${type}`,
  settingsAdd: "settings_add",
  settingsReorder: "settings_reorder",
  settingsOrderNoop: "settings_order_noop",
  settingsMove: (direction: "up" | "down", fieldKey: string) => `settings_move:${direction}:${fieldKey}`,
  settingsField: (index: number) => `settings_field:${index}`,
  settingsAction: (action: SettingsAction, fieldKey: string) => `settings_action:${action}:${fieldKey}`,
  settingsDelete: (fieldKey: string) => `settings_delete:${fieldKey}`,
  settingsBack: "settings_back",
} as const;

export const buttonPattern = {
  menu: /^menu:(register|reconnect|adddetails|addphoto|status|query|settings|disconnect)$/,
  draftEdit: /^draft_edit:(.+)$/,
  draftField: /^draft_field:([^:]+):(\d+)$/,
  draftMode: /^draft_mode:(.+)$/,
  draftDiscard: /^draft_discard:(.+)$/,
  draftConfirm: /^draft_confirm:(.+)$/,
  receiptQr: /^receipt_qr:([^:]+):([^:]+)$/,
  statusDay: /^status_day:(\d{4}-\d{2}-\d{2})$/,
  settingsMove: /^settings_move:(up|down):(.+)$/,
  settingsField: /^settings_field:(\d+)$/,
  settingsAction: /^settings_action:(rename|hint|choices|type|required|active|delete):(.+)$/,
  settingsDelete: /^settings_delete:(.+)$/,
} as const;
