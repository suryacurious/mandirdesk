import type { AppConfig } from "../../types/config";
import type { Temple } from "../../types/receipt";
import { assertSchema, cloneSchema } from "../../types/receipt-fields";
import type { Clock, Identifier, Ledger } from "../../types/integrations";
import type { RegistrationRepository, TempleRepository } from "../../types/storage";

export class Registration {
  constructor(
    private readonly config: AppConfig,
    private readonly temples: TempleRepository,
    private readonly registrations: RegistrationRepository,
    private readonly ledger: Ledger,
    private readonly ids: Identifier,
    private readonly clock: Clock,
  ) {}

  findByGroup(groupChatId: string): Promise<Temple | undefined> {
    return this.temples.findByGroupChatId(groupChatId);
  }

  async register(groupChatId: string, userId: string, name: string, ownerEmail: string): Promise<Temple> {
    const existing = await this.temples.findByGroupChatId(groupChatId);
    if (existing) return existing;
    if (!(await this.registrations.acquire(groupChatId, userId))) throw new Error("Registration is already in progress");
    try {
      const schema = cloneSchema(this.config.defaults.receiptFields);
      assertSchema(schema);
      const temple: Temple = {
        id: this.ids.short(), groupChatId, name, sheetId: "", ownerEmail: ownerEmail.toLowerCase(), schema, createdAt: this.clock.now(),
      };
      await this.temples.create(temple);
      await this.registrations.release(groupChatId);
      return temple;
    } catch (error) {
      await this.registrations.fail(groupChatId, error instanceof Error ? error.message : "Registration failed");
      throw error;
    }
  }

  async completeGoogleSetup(temple: Temple): Promise<Temple> {
    if (temple.sheetId) {
      if (!temple.driveFolderId) {
        temple.driveFolderId = await this.ledger.findLedgerFolderId(temple);
        await this.temples.update(temple);
      }
      return temple;
    }
    return this.replaceGoogleSetup(temple);
  }

  async replaceGoogleSetup(temple: Temple): Promise<Temple> {
    const created = await this.ledger.createTempleLedger(temple, temple.schema.fields);
    temple.sheetId = created.sheetId;
    temple.driveFolderId = created.driveFolderId;
    await this.temples.update(temple);
    return temple;
  }
}
