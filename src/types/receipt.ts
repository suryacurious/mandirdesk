export type ReceiptFieldType = "text" | "date" | "number" | "choice";
export type ReceiptFieldValue = string | number;
export type DraftStatus = "pending" | "confirming";

export interface ReceiptFieldDefinition {
  key: string;
  label: string;
  type: ReceiptFieldType;
  required: boolean;
  active: boolean;
  ocrHint: string;
  choices?: string[];
  displayOrder: number;
}

export interface ReceiptSchema { version: number; fields: ReceiptFieldDefinition[] }
export interface ReceiptData { values: Record<string, ReceiptFieldValue> }

export interface Temple {
  id: string;
  groupChatId: string;
  name: string;
  sheetId: string;
  driveFolderId?: string;
  ownerEmail: string;
  schema: ReceiptSchema;
  createdAt: Date;
}

export interface ReceiptDraft {
  id: string;
  receiptCode: string;
  templeId: string;
  groupChatId: string;
  createdByUserId: string;
  createdByName?: string;
  schema: ReceiptSchema;
  data: ReceiptData;
  status: DraftStatus;
  createdAt: Date;
  updatedAt: Date;
  interactiveMessageIds?: number[];
}

export interface Receipt {
  code: string;
  templeId: string;
  groupChatId: string;
  sheetId: string;
  schema: ReceiptSchema;
  data: ReceiptData;
  createdByUserId: string;
  createdByName?: string;
  createdAt: Date;
  firstViewedAt?: Date;
}

export interface ReceiptView { templeId: string; receiptCode: string; privateChatId: string; viewedAt: Date }
export interface DashboardTotals {
  totalCash: number;
  totalUpi: number;
  incomeTotal: number;
  expenseTotal: number;
  grandTotal: number;
}
export interface DailyTotals { date: string; totals: DashboardTotals }
export interface StatusReport {
  selected: DailyTotals;
  days: DailyTotals[];
  periodTotal: DashboardTotals;
  allTimeTotal: DashboardTotals;
}
export interface LedgerSnapshot { rows: Array<Array<string | number>> }
export interface RegistrationReservation { groupChatId: string; userId: string; state: "running" | "failed"; error?: string; updatedAt: Date }
