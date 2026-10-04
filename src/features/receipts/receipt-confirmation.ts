import type { Receipt, Temple } from "../../types/receipt";
import { cloneSchema, missingRequiredFields } from "../../types/receipt-fields";
import type { Clock, Ledger } from "../../types/integrations";
import type { DraftRepository, ReceiptRepository } from "../../types/storage";
import { GroupFieldResolver } from "../settings/group-fields";

export class ReceiptConfirmation {
  constructor(
    private readonly drafts: DraftRepository,
    private readonly receipts: ReceiptRepository,
    private readonly ledger: Ledger,
    private readonly clock: Clock,
    private readonly groupFields = new GroupFieldResolver([]),
  ) {}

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
      const currentFields = this.groupFields.all(temple);
      const currentKeys = new Set(currentFields.map((field) => field.key));
      const snapshotOnlyFields = draft.schema.fields.filter((field) => !currentKeys.has(field.key));
      const ledgerTemple: Temple = {
        ...temple,
        schema: cloneSchema([...currentFields, ...snapshotOnlyFields], temple.schema.version),
      };
      await this.ledger.appendReceiptIfAbsent(ledgerTemple, receipt);
      await this.receipts.createIfAbsent(receipt);
      await this.drafts.delete(id);
      return receipt;
    } catch (error) {
      await this.drafts.release(id);
      throw error;
    }
  }
}
