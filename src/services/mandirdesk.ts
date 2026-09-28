import type { AppConfig } from "../types/config.js";
import type { DashboardTotals, Receipt, ReceiptData, ReceiptDraft, ReceiptFieldDefinition, ReceiptFieldValue, StatusReport, Temple } from "../types/receipt.js";
import { activeFields, assertSchema, cloneSchema, missingRequiredFields, PAYMENT_MODE_KEY } from "../types/receipt-fields.js";
import type {
  DraftRepository, Identifier, Ledger, LedgerAnswerer, ReceiptRepository, ReceiptViewRepository,
  RegistrationRepository, TempleRepository,
} from "./contracts.js";
import type { Clock } from "./clock.js";

export class TempleService {
  constructor(
    private readonly config: AppConfig,
    private readonly temples: TempleRepository,
    private readonly registrations: RegistrationRepository,
    private readonly ledger: Ledger,
    private readonly ids: Identifier,
    private readonly clock: Clock,
  ) {}

  findByGroup(groupChatId: string): Promise<Temple | undefined> { return this.temples.findByGroupChatId(groupChatId); }

  async register(groupChatId: string, userId: string, name: string, ownerEmail: string): Promise<Temple> {
    const existing = await this.temples.findByGroupChatId(groupChatId);
    if (existing) return existing;
    if (!(await this.registrations.acquire(groupChatId, userId))) throw new Error("Registration is already in progress");
    try {
      const schema = cloneSchema(this.config.defaults.receiptFields);
      assertSchema(schema);
      const sheetId = await this.ledger.createTempleLedger(name, ownerEmail, schema.fields);
      const temple: Temple = {
        id: this.ids.short(), groupChatId, name, sheetId, ownerEmail, schema, createdAt: this.clock.now(),
      };
      await this.temples.create(temple);
      await this.registrations.release(groupChatId);
      return temple;
    } catch (error) {
      await this.registrations.fail(groupChatId, error instanceof Error ? error.message : "Registration failed");
      throw error;
    }
  }

  async saveSchema(temple: Temple): Promise<void> {
    assertSchema(temple.schema);
    temple.schema.version += 1;
    await this.ledger.synchronizeSchema(temple);
    await this.temples.update(temple);
  }
}

export class SchemaService {
  constructor(
    private readonly temples: TempleRepository,
    private readonly ledger: Ledger,
    private readonly reservedSheetColumns: readonly number[] = [],
  ) {}

  async addField(temple: Temple, input: { label: string; type: "text" | "date" | "money" | "choice"; required: boolean; ocrHint: string; choices?: string[] }): Promise<Temple> {
    const keyBase = input.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "field";
    let key = keyBase;
    let suffix = 2;
    while (temple.schema.fields.some((field) => field.key === key)) key = `${keyBase}_${suffix++}`;
    const sheetColumn = this.nextSheetColumn(temple);
    const displayOrder = Math.max(-1, ...temple.schema.fields.map((field) => field.displayOrder)) + 1;
    temple.schema.fields.push({ key, label: input.label, type: input.type, required: input.required, active: true, ocrHint: input.ocrHint, displayOrder, sheetColumn, ...(input.choices ? { choices: input.choices } : {}) });
    return this.save(temple);
  }

  async rename(temple: Temple, key: string, label: string): Promise<Temple> { this.field(temple, key).label = label; return this.save(temple); }
  async changeHint(temple: Temple, key: string, ocrHint: string): Promise<Temple> { this.field(temple, key).ocrHint = ocrHint; return this.save(temple); }
  async toggleRequired(temple: Temple, key: string): Promise<Temple> { const field = this.field(temple, key); if (key === "amount" || key === "paymentMode") throw new Error("System fields must remain required"); field.required = !field.required; return this.save(temple); }
  async toggleActive(temple: Temple, key: string): Promise<Temple> { const field = this.field(temple, key); if (key === "amount" || key === "paymentMode") throw new Error("System fields must remain active"); field.active = !field.active; return this.save(temple); }
  async move(temple: Temple, key: string, direction: -1 | 1): Promise<Temple> {
    const ordered = [...temple.schema.fields].sort((a, b) => a.displayOrder - b.displayOrder);
    const index = ordered.findIndex((field) => field.key === key);
    const other = ordered[index + direction];
    const field = ordered[index];
    if (!field || !other) return temple;
    [field.displayOrder, other.displayOrder] = [other.displayOrder, field.displayOrder];
    return this.save(temple);
  }

  async addMissingConfiguredFields(temple: Temple, configuredFields: ReceiptFieldDefinition[]): Promise<Temple> {
    const additions = configuredFields
      .filter((configured) => !temple.schema.fields.some((field) => field.key === configured.key))
      .sort((a, b) => a.displayOrder - b.displayOrder);
    if (additions.length === 0) {
      await this.ledger.synchronizeSchema(temple);
      return temple;
    }
    for (const configured of additions) {
      for (const field of temple.schema.fields) {
        if (field.displayOrder >= configured.displayOrder) field.displayOrder += 1;
      }
      const occupied = new Set([
        ...temple.schema.fields.map((field) => field.sheetColumn),
        ...this.reservedSheetColumns,
      ]);
      const preferred = configured.sheetColumn;
      const sheetColumn = occupied.has(preferred) ? this.nextSheetColumn(temple) : preferred;
      temple.schema.fields.push({
        ...configured,
        displayOrder: configured.displayOrder,
        sheetColumn,
        ...(configured.choices ? { choices: [...configured.choices] } : {}),
      });
    }
    return this.save(temple);
  }

  private field(temple: Temple, key: string) { const field = temple.schema.fields.find((candidate) => candidate.key === key); if (!field) throw new Error("Field not found"); return field; }
  private nextSheetColumn(temple: Temple): number {
    const occupied = new Set([
      ...temple.schema.fields.map((field) => field.sheetColumn),
      ...this.reservedSheetColumns,
    ]);
    let candidate = Math.max(2, ...occupied) + 1;
    while (occupied.has(candidate)) candidate += 1;
    return candidate;
  }
  private async save(temple: Temple): Promise<Temple> { assertSchema(temple.schema); temple.schema.version += 1; await this.ledger.synchronizeSchema(temple); await this.temples.update(temple); return temple; }
}

export class ReceiptService {
  constructor(
    private readonly drafts: DraftRepository,
    private readonly receipts: ReceiptRepository,
    private readonly ledger: Ledger,
    private readonly ids: Identifier,
    private readonly clock: Clock,
  ) {}

  async startDraft(temple: Temple, userId: string, userName: string, values: Partial<Record<string, ReceiptFieldValue>> = {}): Promise<ReceiptDraft> {
    await this.drafts.deleteActiveForUser(temple.groupChatId, userId);
    const now = this.clock.now();
    const presentValues = Object.fromEntries(
      Object.entries(values).filter((entry): entry is [string, ReceiptFieldValue] => entry[1] !== undefined),
    );
    const draft: ReceiptDraft = {
      id: this.ids.short(), receiptCode: this.ids.short(), templeId: temple.id,
      groupChatId: temple.groupChatId, createdByUserId: userId, createdByName: userName,
      schema: cloneSchema(temple.schema.fields, temple.schema.version), data: { values: presentValues },
      status: "pending", createdAt: now, updatedAt: now,
    };
    await this.drafts.create(draft);
    return draft;
  }

  getDraft(id: string): Promise<ReceiptDraft | undefined> { return this.drafts.find(id); }

  async setValue(id: string, key: string, value: ReceiptFieldValue): Promise<ReceiptDraft | undefined> {
    const draft = await this.drafts.find(id);
    if (!draft || draft.status !== "pending") return undefined;
    const field = activeFields(draft.schema).find((candidate) => candidate.key === key);
    if (!field) return undefined;
    draft.data.values[key] = value;
    draft.updatedAt = this.clock.now();
    await this.drafts.update(draft);
    return draft;
  }

  async togglePaymentMode(id: string): Promise<ReceiptDraft | undefined> {
    const draft = await this.drafts.find(id);
    if (!draft || draft.status !== "pending") return undefined;
    draft.data.values[PAYMENT_MODE_KEY] = draft.data.values[PAYMENT_MODE_KEY] === "Cash" ? "UPI" : "Cash";
    draft.updatedAt = this.clock.now();
    await this.drafts.update(draft);
    return draft;
  }

  async trackInteractiveMessage(id: string, messageId: number): Promise<void> {
    const draft = await this.drafts.find(id);
    if (!draft || draft.status !== "pending") return;
    draft.interactiveMessageIds = [...new Set([...(draft.interactiveMessageIds ?? []), messageId])];
    draft.updatedAt = this.clock.now();
    await this.drafts.update(draft);
  }

  async confirm(id: string, temple: Temple): Promise<Receipt> {
    const draft = await this.drafts.claim(id);
    if (!draft) throw new Error("Draft is no longer available");
    const missing = missingRequiredFields(draft.schema, draft.data.values);
    if (missing.length > 0) {
      await this.drafts.release(id);
      throw new Error(`Missing required fields: ${missing.map((field) => field.label).join(", ")}`);
    }
    const receipt: Receipt = {
      code: draft.receiptCode, templeId: draft.templeId, groupChatId: draft.groupChatId,
      sheetId: temple.sheetId, schema: draft.schema, data: draft.data,
      createdByUserId: draft.createdByUserId,
      ...(draft.createdByName ? { createdByName: draft.createdByName } : {}),
      createdAt: this.clock.now(),
    };
    try {
      await this.ledger.appendReceiptIfAbsent(temple, receipt);
      await this.receipts.createIfAbsent(receipt);
      await this.drafts.delete(id);
      return receipt;
    } catch (error) {
      await this.drafts.release(id);
      throw error;
    }
  }

  discard(id: string): Promise<void> { return this.drafts.delete(id); }
}

export class DeliveryService {
  constructor(
    private readonly temples: TempleRepository,
    private readonly receipts: ReceiptRepository,
    private readonly views: ReceiptViewRepository,
    private readonly ledger: Ledger,
    private readonly clock: Clock,
  ) {}

  async deliver(templeId: string, receiptCode: string, privateChatId: string): Promise<{ temple: Temple; receipt: Receipt } | undefined> {
    const [temple, receipt] = await Promise.all([this.temples.findById(templeId), this.receipts.find(templeId, receiptCode)]);
    if (!temple || !receipt) return undefined;
    const viewedAt = this.clock.now();
    await this.views.record({ templeId, receiptCode, privateChatId, viewedAt });
    if (!receipt.firstViewedAt) {
      try {
        await this.ledger.markDelivered(temple, receiptCode);
        await this.receipts.markFirstViewed(templeId, receiptCode, viewedAt);
      } catch {
        // Receipt delivery must succeed even when the Sheet is temporarily unavailable.
      }
    }
    return { temple, receipt };
  }
}

export class StatusService {
  constructor(private readonly receipts: ReceiptRepository, private readonly clock: Clock) {}

  async day(templeId: string, date: string): Promise<DashboardTotals> {
    const { from, to } = this.clock.dayRange(date);
    return this.receipts.totals(templeId, from, to);
  }

  today(templeId: string): Promise<DashboardTotals> { return this.day(templeId, this.clock.dateKey()); }

  async report(templeId: string, selectedDate?: string): Promise<StatusReport> {
    const dates = this.clock.recentDateKeys(7);
    const days = await Promise.all(dates.map(async (date) => ({ date, totals: await this.day(templeId, date) })));
    const selected = days.find((day) => day.date === selectedDate)
      ?? { date: selectedDate ?? this.clock.dateKey(), totals: await this.day(templeId, selectedDate ?? this.clock.dateKey()) };
    const periodTotal = days.reduce<DashboardTotals>((total, day) => ({
      totalCash: total.totalCash + day.totals.totalCash,
      totalUpi: total.totalUpi + day.totals.totalUpi,
      grandTotal: total.grandTotal + day.totals.grandTotal,
    }), { totalCash: 0, totalUpi: 0, grandTotal: 0 });
    const allTimeTotal = await this.receipts.totals(templeId, new Date(0), new Date("9999-12-31T23:59:59.999Z"));
    return { selected, days, periodTotal, allTimeTotal };
  }
}

export class QueryService {
  constructor(private readonly ledger: Ledger, private readonly answerer: LedgerAnswerer) {}

  async answer(temple: Temple, question: string): Promise<string> {
    const cleaned = question.trim();
    if (!cleaned) throw new Error("A question is required");
    return this.answerer.answer(cleaned, await this.ledger.snapshot(temple));
  }
}

export function receiptData(values: Record<string, ReceiptFieldValue>): ReceiptData { return { values }; }
