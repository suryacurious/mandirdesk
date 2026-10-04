import { google } from "googleapis";
import type { AppConfig } from "../../types/config";

export type GoogleApiAuth = InstanceType<typeof google.auth.OAuth2>;

export function createGoogleAuth(
  config: AppConfig["google"],
  refreshToken: string,
  onRotate?: (refreshToken: string) => Promise<void>,
): GoogleApiAuth {
  const client = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri || undefined);
  client.setCredentials({ refresh_token: refreshToken });
  client.on("tokens", (tokens) => {
    if (tokens.refresh_token && onRotate) {
      void onRotate(tokens.refresh_token).catch((error: unknown) => {
        console.error("Could not persist rotated Google credentials", error instanceof Error ? error.message : "unknown error");
      });
    }
  });
  return client;
}

export function isInvalidGoogleGrant(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const candidate = error as Error & { response?: { data?: { error?: string } }; code?: string };
  return candidate.response?.data?.error === "invalid_grant"
    || candidate.code === "invalid_grant"
    || /invalid_grant/i.test(candidate.message);
}
