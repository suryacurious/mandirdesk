import { google } from "googleapis";
import type { AppConfig } from "../types/config.js";

export type GoogleApiAuth = InstanceType<typeof google.auth.OAuth2> | InstanceType<typeof google.auth.JWT>;

export interface GoogleRefreshTokenStore {
  load(): Promise<string | undefined>;
  save(refreshToken: string): Promise<void>;
}

export interface GoogleAuthSession {
  client: GoogleApiAuth;
  ready(): Promise<void>;
}

export function createGoogleAuth(
  config: AppConfig["google"],
  refreshTokens?: GoogleRefreshTokenStore,
): GoogleAuthSession {
  if (config.authMode === "service_account") {
    const client = new google.auth.JWT({
      email: config.serviceAccountEmail,
      key: config.serviceAccountPrivateKey.replace(/\\n/g, "\n"),
      scopes: config.scopes,
      ...(config.delegatedUserEmail ? { subject: config.delegatedUserEmail } : {}),
    });
    return { client, ready: async () => undefined };
  }

  const client = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
  client.setCredentials({ refresh_token: config.refreshToken });
  client.on("tokens", (tokens) => {
    if (tokens.refresh_token && refreshTokens) {
      void refreshTokens.save(tokens.refresh_token).catch((error: unknown) => {
        console.error("Could not persist the rotated Google refresh token", error);
      });
    }
  });

  let initialization: Promise<void> | undefined;
  return {
    client,
    ready() {
      initialization ??= (async () => {
        const persisted = await refreshTokens?.load();
        if (persisted) client.setCredentials({ ...client.credentials, refresh_token: persisted });
      })();
      return initialization;
    },
  };
}
