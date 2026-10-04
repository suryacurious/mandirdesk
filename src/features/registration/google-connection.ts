import type { GoogleAuthorization, GoogleTokenVault } from "../../types/integrations";
import type { TempleRepository } from "../../types/storage";
import type { Temple } from "../../types/receipt";
import type { Registration } from "./registration";

/** Connects a temple to Google without knowing how OAuth or HTTP works. */
export class GoogleConnection {
  constructor(
    private readonly temples: TempleRepository,
    private readonly tokens: GoogleTokenVault,
    private readonly registration: Registration,
    private readonly authorization: GoogleAuthorization,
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
    await this.tokens.put(temple.id, result.refreshToken);
    return this.registration.completeGoogleSetup(temple);
  }

  async disconnect(templeId: string): Promise<void> {
    const refreshToken = await this.tokens.get(templeId);
    if (!refreshToken) return;
    await this.authorization.revoke(refreshToken);
    await this.tokens.delete(templeId);
  }
}
