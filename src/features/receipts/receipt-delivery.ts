import type { Receipt, Temple } from "../../types/receipt";
import type { Clock, Ledger } from "../../types/integrations";
import type { ReceiptRepository, ReceiptViewRepository, TempleRepository } from "../../types/storage";

export class ReceiptDelivery {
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
