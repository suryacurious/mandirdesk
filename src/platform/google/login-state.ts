import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { google } from "googleapis";
import type { AppConfig } from "../../types/config";
import type { GoogleAuthorization, GoogleAuthorizationResult } from "../../types/integrations";
import type { Temple } from "../../types/receipt";

interface LoginState {
  templeId: string;
  groupChatId: string;
  userId: string;
  expiresAt: number;
  codeVerifier: string;
}

export interface LoginOAuthClient {
  generateAuthUrl(options?: any): string;
  getToken(options: string | { code: string; codeVerifier: string }): Promise<{ tokens: any }>;
  setCredentials(tokens: any): void;
}

type OAuthClientFactory = () => LoginOAuthClient;
type GoogleEmailReader = (client: LoginOAuthClient) => Promise<string | undefined>;

export function googleRedirectUri(config: AppConfig): string {
  return config.google.redirectUri || `${config.app.baseUrl.replace(/\/$/, "")}/api/google-oauth`;
}

/** Owns Google SDK, PKCE state, token exchange, account lookup, and revocation. */
export class GoogleOAuth implements GoogleAuthorization {
  constructor(
    private readonly config: AppConfig,
    private readonly oauthFactory: OAuthClientFactory = () => this.defaultClient(),
    private readonly emailReader: GoogleEmailReader = async (client) => {
      const profile = await google.oauth2({
        version: "v2",
        auth: client as unknown as InstanceType<typeof google.auth.OAuth2>,
      }).userinfo.get();
      return profile.data.email ?? undefined;
    },
    private readonly http: typeof fetch = fetch,
  ) {}

  authorizationUrl(temple: Pick<Temple, "id" | "groupChatId" | "ownerEmail">, userId: string): string {
    const codeVerifier = randomBytes(32).toString("base64url");
    const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
    const state = this.seal({
      templeId: temple.id,
      groupChatId: temple.groupChatId,
      userId,
      expiresAt: Date.now() + 10 * 60_000,
      codeVerifier,
    });
    return this.oauthFactory().generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: this.config.google.scopes,
      login_hint: temple.ownerEmail,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });
  }

  async exchange(code: string, signedState: string): Promise<GoogleAuthorizationResult> {
    const state = this.verify(signedState);
    const client = this.oauthFactory();
    const result = await client.getToken({ code, codeVerifier: state.codeVerifier });
    client.setCredentials(result.tokens);
    const email = await this.emailReader(client);
    const refreshToken = result.tokens.refresh_token as string | undefined;
    return {
      templeId: state.templeId,
      groupChatId: state.groupChatId,
      ...(email ? { email } : {}),
      ...(refreshToken ? { refreshToken } : {}),
    };
  }

  async revoke(refreshToken: string): Promise<void> {
    let response: Response;
    try {
      response = await this.http("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }),
      });
    } catch {
      throw new Error("Google could not be reached to revoke this authorization. Please try again");
    }
    // A 400 means Google already invalidated the token, so local removal is safe.
    if (!response.ok && response.status !== 400) {
      throw new Error(`Google authorization revocation failed with HTTP ${response.status}`);
    }
  }

  private defaultClient(): LoginOAuthClient {
    return new google.auth.OAuth2(
      this.config.google.clientId,
      this.config.google.clientSecret,
      googleRedirectUri(this.config),
    ) as unknown as LoginOAuthClient;
  }

  private stateKey(): Buffer {
    const key = Buffer.from(this.config.vault.encryptionKey, "base64");
    if (key.length !== 32) throw new Error("Google token encryption key must decode to exactly 32 bytes");
    return key;
  }

  private seal(state: LoginState): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.stateKey(), iv);
    cipher.setAAD(Buffer.from("mandirdesk-google-oauth-state-v1"));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64url"), ciphertext.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
  }

  private verify(value: string): LoginState {
    let state: LoginState;
    try {
      const [version, iv, ciphertext, tag] = value.split(".");
      if (version !== "v1" || !iv || !ciphertext || !tag) throw new Error("invalid");
      const decipher = createDecipheriv("aes-256-gcm", this.stateKey(), Buffer.from(iv, "base64url"));
      decipher.setAAD(Buffer.from("mandirdesk-google-oauth-state-v1"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]);
      state = JSON.parse(plaintext.toString("utf8")) as LoginState;
    } catch {
      throw new Error("Invalid login state");
    }
    if (!state.templeId || !state.groupChatId || !state.userId || !state.codeVerifier || state.expiresAt < Date.now()) {
      throw new Error("This authorization link expired. Run /reconnect again");
    }
    return state;
  }
}
