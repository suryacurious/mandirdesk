import type { DashboardTotals, Receipt, ReceiptDraft, ReceiptView, RegistrationReservation, Temple } from "./receipt";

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

/** Rewrites chat-bound records after Telegram replaces a basic group's ID during a supergroup upgrade. */
export interface SupergroupUpgradeStore {
  updateChatId(oldGroupChatId: string, newGroupChatId: string): Promise<void>;
}
