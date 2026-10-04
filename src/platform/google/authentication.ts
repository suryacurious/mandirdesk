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

export function isGoogleAuthorizationFailure(error: unknown): boolean {
  if (isInvalidGoogleGrant(error)) return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    code?: string | number;
    response?: { status?: number; data?: { error?: string | { errors?: Array<{ reason?: string }> }; error_description?: string } };
    errors?: Array<{ reason?: string }>;
    message?: string;
  };
  const reasons = [
    ...(candidate.errors ?? []),
    ...(typeof candidate.response?.data?.error === "object" ? candidate.response.data.error.errors ?? [] : []),
  ].map(({ reason }) => reason);
  return candidate.code === 401
    || candidate.code === "401"
    || candidate.response?.status === 401
    || reasons.some((reason) => reason === "authError" || reason === "invalidCredentials" || reason === "insufficientPermissions")
    || /invalid credentials|login required|insufficient authentication scopes/i.test(candidate.message ?? "")
    || /invalid credentials|login required|insufficient authentication scopes/i.test(candidate.response?.data?.error_description ?? "");
}

export function isGoogleResourceNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: string | number; response?: { status?: number } };
  return candidate.code === 404 || candidate.code === "404" || candidate.response?.status === 404;
}
