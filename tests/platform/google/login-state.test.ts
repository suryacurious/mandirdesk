import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { GoogleOAuth, googleRedirectUri } from "../../../src/platform/google/login-state";
import { mockFetch } from "../../support/fakes";
import { templeFixture, testConfig } from "../../support/fixtures";

test("Google OAuth binds an authorization code to a fresh PKCE verifier", async () => {
  const source = templeFixture();
  let authorizeOptions: any;
  let exchangeOptions: any;
  const oauth = new GoogleOAuth(
    testConfig,
    () => ({
      generateAuthUrl: (options?: any) => {
        authorizeOptions = options;
        return `https://accounts.example/authorize?state=${encodeURIComponent(String(options.state))}`;
      },
      getToken: async (options) => {
        exchangeOptions = options;
        return { tokens: { refresh_token: "refresh-token" } };
      },
      setCredentials: () => undefined,
    }),
    async () => source.ownerEmail,
  );

  const state = new URL(oauth.authorizationUrl(source, "42")).searchParams.get("state")!;
  assert.equal(authorizeOptions.code_challenge_method, "S256");
  assert.deepEqual(authorizeOptions.scope, [
    "openid", "email", "https://www.googleapis.com/auth/drive.file",
  ]);
  assert.equal(authorizeOptions.include_granted_scopes, undefined);
  assert.doesNotMatch(state, /temple01|-1001/);
  const result = await oauth.exchange("authorization-code", state);
  assert.equal(result.email, source.ownerEmail);
  assert.equal(result.refreshToken, "refresh-token");
  assert.equal(exchangeOptions.code, "authorization-code");
  assert.equal(
    createHash("sha256").update(exchangeOptions.codeVerifier).digest("base64url"),
    authorizeOptions.code_challenge,
  );
});

test("Google OAuth prefers configured redirect URI and otherwise derives it from app URL", () => {
  assert.equal(googleRedirectUri(testConfig), "https://example.test/api/google-oauth");
  const derived = structuredClone(testConfig);
  derived.google.redirectUri = "";
  derived.app.baseUrl = "https://mandirdesk.example/";
  assert.equal(googleRedirectUri(derived), "https://mandirdesk.example/api/google-oauth");
});

test("Google OAuth revocation accepts an already-invalid token response", async () => {
  let requestBody = "";
  const oauth = new GoogleOAuth(
    testConfig,
    () => ({ generateAuthUrl: () => "", getToken: async () => ({ tokens: {} }), setCredentials: () => undefined }),
    async () => undefined,
    mockFetch((_url, init) => {
      requestBody = String(init?.body);
      return new Response(null, { status: 400 });
    }),
  );
  await oauth.revoke("refresh-token");
  assert.match(requestBody, /token=refresh-token/);
});
