import type { ReceiptDraft, ReceiptFieldValue, Temple } from "../../types/receipt";
import { activeFields, PAYMENT_MODE_KEY } from "../../types/receipt-fields";
import type { Clock, Identifier } from "../../types/integrations";
import type { DraftRepository } from "../../types/storage";
import { GroupFieldResolver } from "../settings/group-fields";

export class ReceiptDrafts {
  constructor(
    private readonly drafts: DraftRepository,
    private readonly ids: Identifier,
    private readonly clock: Clock,
    private readonly groupFields = new GroupFieldResolver([]),
  ) {}

  async start(temple: Temple, userId: string, userName: string, values: Partial<Record<string, ReceiptFieldValue>> = {}): Promise<ReceiptDraft> {
    await this.drafts.deleteActiveForUser(temple.groupChatId, userId);
    const now = this.clock.now();
    const presentValues = Object.fromEntries(
      Object.entries(values).filter((entry): entry is [string, ReceiptFieldValue] => entry[1] !== undefined),
    );
    const draft: ReceiptDraft = {
      id: this.ids.short(), receiptCode: this.ids.short(), templeId: temple.id,
      groupChatId: temple.groupChatId, createdByUserId: userId, createdByName: userName,
      schema: this.groupFields.schema(temple), data: { values: presentValues },
      status: "pending", createdAt: now, updatedAt: now,
    };
    await this.drafts.create(draft);
    return draft;
  }

  get(id: string): Promise<ReceiptDraft | undefined> { return this.drafts.find(id); }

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
    const configured = activeFields(draft.schema).find((field) => field.key === PAYMENT_MODE_KEY)?.choices;
    const choices = configured?.length ? configured : ["Cash", "UPI"];
    const current = choices.indexOf(String(draft.data.values[PAYMENT_MODE_KEY] ?? ""));
    draft.data.values[PAYMENT_MODE_KEY] = choices[(current + 1) % choices.length]!;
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

  discard(id: string): Promise<void> { return this.drafts.delete(id); }
  discardActiveForUser(groupChatId: string, userId: string): Promise<void> { return this.drafts.deleteActiveForUser(groupChatId, userId); }
}
