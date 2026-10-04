import type { DashboardTotals, Receipt, ReceiptDraft, ReceiptView, RegistrationReservation, Temple } from "../../src/types/receipt";
import type {
  ConversationStateRepository, DraftRepository, ReceiptRepository, ReceiptViewRepository,
  RegistrationRepository, TempleRepository,
} from "../../src/types/storage";
import { Clock, type GoogleTokenVault, type Identifier, type Ledger } from "../../src/types/integrations";

export function mockFetch(
  handler: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => Response | Promise<Response>,
): typeof fetch {
  return handler as typeof fetch;
}

export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

export class FixedClock extends Clock {
  constructor(timezone: string, private current: Date) { super(timezone); }
  override now(): Date { return new Date(this.current); }
  set(date: Date): void { this.current = new Date(date); }
}

export class SequenceIdentifier implements Identifier {
  private next = 0;
  short(): string { return `identifier${++this.next}`; }
}

export class FakeLedger implements Ledger {
  createCount = 0;
  findFolderCount = 0;
  appendCount = 0;
  lastReceipt: Receipt | undefined;
  deliveredCount = 0;
  schemaSyncCount = 0;

  async createTempleLedger(): Promise<{ sheetId: string; driveFolderId: string }> {
    this.createCount += 1;
    return { sheetId: "sheet-1", driveFolderId: "folder-1" };
  }
  async findLedgerFolderId(): Promise<string> { this.findFolderCount += 1; return "folder-existing"; }
  async appendReceiptIfAbsent(_temple: Temple, receipt: Receipt): Promise<void> {
    this.appendCount += 1;
    this.lastReceipt = receipt;
  }
  async markDelivered(): Promise<void> { this.deliveredCount += 1; }
  async synchronizeSchema(): Promise<void> { this.schemaSyncCount += 1; }
  async snapshot() { return { rows: [["Amount"], [100]] }; }
  async verify(): Promise<void> {}
}

export class MemoryGoogleTokenVault implements GoogleTokenVault {
  readonly tokens = new Map<string, string>();
  async get(templeId: string): Promise<string | undefined> { return this.tokens.get(templeId); }
  async put(templeId: string, refreshToken: string): Promise<void> { this.tokens.set(templeId, refreshToken); }
  async delete(templeId: string): Promise<void> { this.tokens.delete(templeId); }
}

export class MemoryTempleRepository implements TempleRepository {
  readonly items = new Map<string, Temple>();
  async findByGroupChatId(groupChatId: string) { return [...this.items.values()].find((temple) => temple.groupChatId === groupChatId); }
  async findById(id: string) { return this.items.get(id); }
  async create(temple: Temple) { if (await this.findByGroupChatId(temple.groupChatId)) throw new Error("duplicate group"); this.items.set(temple.id, structuredClone(temple)); }
  async update(temple: Temple) { this.items.set(temple.id, structuredClone(temple)); }
  async list() { return [...this.items.values()].map((temple) => structuredClone(temple)); }
}

export class MemoryRegistrationRepository implements RegistrationRepository {
  readonly items = new Map<string, RegistrationReservation>();
  async acquire(groupChatId: string, userId: string) { const current = this.items.get(groupChatId); if (current?.state === "running") return false; this.items.set(groupChatId, { groupChatId, userId, state: "running", updatedAt: new Date() }); return true; }
  async fail(groupChatId: string, error: string) { const current = this.items.get(groupChatId); if (current) this.items.set(groupChatId, { ...current, state: "failed", error, updatedAt: new Date() }); }
  async release(groupChatId: string) { this.items.delete(groupChatId); }
  async find(groupChatId: string) { return this.items.get(groupChatId); }
}

export class MemoryDraftRepository implements DraftRepository {
  readonly items = new Map<string, ReceiptDraft>();
  async create(draft: ReceiptDraft) { this.items.set(draft.id, structuredClone(draft)); }
  async find(id: string) { const value = this.items.get(id); return value ? structuredClone(value) : undefined; }
  async update(draft: ReceiptDraft) { this.items.set(draft.id, structuredClone(draft)); }
  async claim(id: string) { const draft = this.items.get(id); if (!draft || draft.status !== "pending") return undefined; draft.status = "confirming"; return structuredClone(draft); }
  async release(id: string) { const draft = this.items.get(id); if (draft) draft.status = "pending"; }
  async delete(id: string) { this.items.delete(id); }
  async deleteActiveForUser(groupChatId: string, userId: string) { for (const [id, draft] of this.items) if (draft.groupChatId === groupChatId && draft.createdByUserId === userId) this.items.delete(id); }
}

export class MemoryReceiptRepository implements ReceiptRepository {
  readonly items = new Map<string, Receipt>();
  async createIfAbsent(receipt: Receipt) { this.items.set(`${receipt.templeId}:${receipt.code}`, structuredClone(receipt)); }
  async find(templeId: string, code: string) { return this.items.get(`${templeId}:${code}`); }
  async markFirstViewed(templeId: string, code: string, viewedAt: Date) { const receipt = this.items.get(`${templeId}:${code}`); if (!receipt || receipt.firstViewedAt) return false; receipt.firstViewedAt = viewedAt; return true; }
  async totals(templeId: string, from: Date, to: Date): Promise<DashboardTotals> { let totalCash = 0; let totalUpi = 0; let incomeTotal = 0; let expenseTotal = 0; for (const receipt of this.items.values()) { if (receipt.templeId !== templeId || receipt.createdAt < from || receipt.createdAt >= to) continue; const amount = Number(receipt.data.values.amount ?? 0); if (receipt.data.values.paymentMode === "UPI") totalUpi += amount; else if (receipt.data.values.paymentMode === "Cash") totalCash += amount; if (amount > 0) incomeTotal += amount; else if (amount < 0) expenseTotal += amount; } return { totalCash, totalUpi, incomeTotal, expenseTotal, grandTotal: incomeTotal + expenseTotal }; }
}

export class MemoryReceiptViewRepository implements ReceiptViewRepository { readonly items: ReceiptView[] = []; async record(view: ReceiptView) { this.items.push(structuredClone(view)); } }
export class MemoryConversationStateRepository implements ConversationStateRepository { readonly items = new Map<string, unknown>(); async read(key: string) { return this.items.get(key); } async write(key: string, state: unknown) { this.items.set(key, state); } async delete(key: string) { this.items.delete(key); } }
