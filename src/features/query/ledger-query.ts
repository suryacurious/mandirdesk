import type { Temple } from "../../types/receipt";
import type { Ledger, LedgerAnswerer } from "../../types/integrations";

export class LedgerQuery {
  constructor(private readonly ledger: Ledger, private readonly answerer: LedgerAnswerer) {}

  async answer(temple: Temple, question: string): Promise<string> {
    const cleaned = question.trim();
    if (!cleaned) throw new Error("A question is required");
    return this.answerer.answer(cleaned, await this.ledger.snapshot(temple));
  }
}
