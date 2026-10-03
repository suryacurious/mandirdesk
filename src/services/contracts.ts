import type {
  DashboardTotals, LedgerSnapshot, Receipt, ReceiptData, ReceiptDraft, ReceiptFieldDefinition,
  ReceiptFieldValue, ReceiptView, RegistrationReservation, Temple,
} from "../types/receipt.js";

export interface TempleRepository {
  findByGroupChatId(groupChatId: string): Promise<Temple | undefined>;
  findById(id: string): Promise<Temple | undefined>;
  create(temple: Temple): Promise<void>;
  update(temple: Temple): Promise<void>;
  list(): Promise<Temple[]>;
}

export interface RegistrationRepository {
  acquire(groupChatId: string, userId: string): Promise<boolean>;
  fail(groupChatId: string, message: string): Promise<void>;
  release(groupChatId: string): Promise<void>;
  find(groupChatId: string): Promise<RegistrationReservation | undefined>;
}

export interface DraftRepository {
  create(draft: ReceiptDraft): Promise<void>;
  find(id: string): Promise<ReceiptDraft | undefined>;
  update(draft: ReceiptDraft): Promise<void>;
  claim(id: string): Promise<ReceiptDraft | undefined>;
  release(id: string): Promise<void>;
  delete(id: string): Promise<void>;
  deleteActiveForUser(groupChatId: string, userId: string): Promise<void>;
}

export interface ReceiptRepository {
  createIfAbsent(receipt: Receipt): Promise<void>;
  find(templeId: string, code: string): Promise<Receipt | undefined>;
  markFirstViewed(templeId: string, code: string, viewedAt: Date): Promise<boolean>;
  totals(templeId: string, from: Date, to: Date): Promise<DashboardTotals>;
}

export interface ReceiptViewRepository { record(view: ReceiptView): Promise<void> }

export interface ConversationStateRepository {
  read(key: string): Promise<unknown | undefined>;
  write(key: string, state: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface GroupMigration {
  move(oldGroupChatId: string, newGroupChatId: string): Promise<void>;
}

export interface Ledger {
  createTempleLedger(temple: Temple, fields: ReceiptFieldDefinition[]): Promise<{ sheetId: string; driveFolderId: string }>;
  appendReceiptIfAbsent(temple: Temple, receipt: Receipt): Promise<void>;
  markDelivered(temple: Temple, receiptCode: string): Promise<void>;
  synchronizeSchema(temple: Temple): Promise<void>;
  snapshot(temple: Temple): Promise<LedgerSnapshot>;
}

export interface GoogleTokenVault {
  get(templeId: string): Promise<string | undefined>;
  put(templeId: string, refreshToken: string): Promise<void>;
  delete(templeId: string): Promise<void>;
}

export interface LedgerAnswerer { answer(question: string, snapshot: LedgerSnapshot): Promise<string> }

export interface ReceiptReader {
  read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>>;
}

export interface QrGenerator { create(payload: string): Promise<Buffer> }
export interface Identifier { short(): string }
