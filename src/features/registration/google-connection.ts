import { GoogleSheetNotFoundError, type CommandMenu, type GoogleAuthorization, type GoogleLedgerAccess, type GoogleTokenVault } from "../../types/integrations";
import type { TempleRepository } from "../../types/storage";
import type { Temple } from "../../types/receipt";
import type { Registration } from "./registration";

/** Keeps Telegram command scopes aligned with every persisted credential change. */
export class MenuRefreshingGoogleTokenVault implements GoogleTokenVault {
  constructor(
    private readonly stored: GoogleTokenVault,
    private readonly temples: TempleRepository,
    private readonly commands: CommandMenu,
  ) {}

  get(templeId: string): Promise<string | undefined> { return this.stored.get(templeId); }

  async put(templeId: string, refreshToken: string): Promise<void> {
    await this.stored.put(templeId, refreshToken);
    const temple = await this.temples.findById(templeId);
    if (temple) await this.commands.syncGroup(temple.groupChatId, temple.sheetId ? "connected" : "locked").catch(() => undefined);
  }

  async delete(templeId: string): Promise<void> {
    await this.stored.delete(templeId);
    const temple = await this.temples.findById(templeId);
    if (temple) await this.commands.syncGroup(temple.groupChatId, "locked").catch(() => undefined);
  }
}

/** Connects a temple to Google without knowing how OAuth or HTTP works. */
export class GoogleConnection {
  constructor(
    private readonly temples: TempleRepository,
    private readonly tokens: GoogleTokenVault,
    private readonly registration: Registration,
    private readonly authorization: GoogleAuthorization,
    private readonly access: GoogleLedgerAccess = { verify: async () => undefined },
    private readonly commands: CommandMenu = { syncGroup: async () => undefined, clearMemberOverride: async () => undefined },
  ) {}

  authorizationUrl(temple: Pick<Temple, "id" | "groupChatId" | "ownerEmail">, userId: string): string {
    return this.authorization.authorizationUrl(temple, userId);
  }

  async complete(code: string, signedState: string): Promise<Temple> {
    const result = await this.authorization.exchange(code, signedState);
    const temple = await this.temples.findById(result.templeId);
    if (!temple || temple.groupChatId !== result.groupChatId) throw new Error("This login request is no longer valid");
    const email = result.email?.trim().toLowerCase();
    if (!email || email !== temple.ownerEmail.trim().toLowerCase()) {
      throw new Error(`Use the configured administrator account: ${temple.ownerEmail}`);
    }
    if (!result.refreshToken) {
      throw new Error("Google did not provide a refresh token. Revoke the prior grant and try /reconnect again");
    }
    const needsFirstLedger = !temple.sheetId;
    await this.tokens.put(temple.id, result.refreshToken);
    try {
      let connected = temple;
      try {
        connected = await this.registration.completeGoogleSetup(temple);
        await this.access.verify(connected);
      } catch (error) {
        if (!(error instanceof GoogleSheetNotFoundError)) throw error;
        connected = await this.registration.replaceGoogleSetup(connected);
        await this.access.verify(connected);
      }
      // A new registration had no Sheet when the token was first saved, so its
      // first vault write left the command menu locked.
      if (needsFirstLedger) await this.tokens.put(connected.id, result.refreshToken);
      return connected;
    } catch (error) {
      await this.commands.syncGroup(temple.groupChatId, "locked").catch(() => undefined);
      throw error;
    }
  }

  async disconnect(templeId: string): Promise<void> {
    const refreshToken = await this.tokens.get(templeId);
    if (!refreshToken) return;
    await this.authorization.revoke(refreshToken);
    await this.tokens.delete(templeId);
  }
}
