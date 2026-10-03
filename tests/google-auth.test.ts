import assert from "node:assert/strict";
import test from "node:test";
import { google } from "googleapis";
import { createGoogleAuth, type GoogleRefreshTokenStore } from "../src/integrations/google-auth.js";
import { readConfig } from "../src/load-config.js";

test("Google OAuth loads a persisted refresh token once and saves rotated refresh tokens", async () => {
  const saved: string[] = [];
  let loads = 0;
  const store: GoogleRefreshTokenStore = {
    async load() { loads += 1; return "persisted-refresh-token"; },
    async save(refreshToken) { saved.push(refreshToken); },
  };
  const session = createGoogleAuth(readConfig().google, store);

  await Promise.all([session.ready(), session.ready()]);
  assert.equal(loads, 1);
  assert.equal(session.client.credentials.refresh_token, "persisted-refresh-token");

  session.client.emit("tokens", { refresh_token: "rotated-refresh-token" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved, ["rotated-refresh-token"]);
});

test("Google service-account auth needs no refresh-token store", async () => {
  const config = readConfig().google;
  const session = createGoogleAuth({
    ...config,
    authMode: "service_account",
    serviceAccountEmail: "bot@example.iam.gserviceaccount.com",
    serviceAccountPrivateKey: "first\\nsecond",
  });

  await session.ready();
  assert.ok(session.client instanceof google.auth.JWT);
});
