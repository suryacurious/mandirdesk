import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { GoogleLoginService } from "../src/integrations/google-login.js";
import { MemoryGoogleTokenVault } from "../src/integrations/google-token-vault.js";
import { readConfig } from "../src/load-config.js";
import { MemoryTempleRepository } from "../src/storage/memory.js";
import type { Temple } from "../src/types/receipt.js";
import { cloneSchema } from "../src/types/receipt-fields.js";

const config = readConfig();

function temple(): Temple {
  return {
    id: "temple-login", groupChatId: "-1001", name: "Temple", sheetId: "sheet-existing",
    driveFolderId: "folder-existing", ownerEmail: "admin@example.com",
    schema: cloneSchema(config.defaults.receiptFields), createdAt: new Date("2026-10-03T00:00:00Z"),
  };
}

function oauthFactory(refreshToken = "refresh-token") {
  return () => ({
    generateAuthUrl: (options?: any) => `https://accounts.example/authorize?state=${encodeURIComponent(String(options?.state ?? ""))}`,
    getToken: async () => ({ tokens: { refresh_token: refreshToken } }),
    setCredentials: () => undefined,
  });
}

function stateFrom(service: GoogleLoginService, source: Temple): string {
  return new URL(service.authorizationUrl(source, "42")).searchParams.get("state")!;
}

test("Google reconnect rejects a different account without saving its token", async () => {
  const temples = new MemoryTempleRepository();
  const source = temple();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let completed = 0;
  const service = new GoogleLoginService(
    config, temples, tokens,
    { completeGoogleSetup: async () => { completed += 1; return source; } } as never,
    oauthFactory(), async () => "intruder@example.com",
  );

  await assert.rejects(service.complete("code", stateFrom(service, source)), /configured administrator account/);
  assert.equal(await tokens.get(source.id), undefined);
  assert.equal(completed, 0);
});

test("Google reconnect saves the matching account token and reuses setup", async () => {
  const temples = new MemoryTempleRepository();
  const source = temple();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let completed = 0;
  const service = new GoogleLoginService(
    config, temples, tokens,
    { completeGoogleSetup: async (value: Temple) => { completed += 1; return value; } } as never,
    oauthFactory(), async () => " ADMIN@example.com ",
  );

  const result = await service.complete("code", stateFrom(service, source));
  assert.equal(result.sheetId, "sheet-existing");
  assert.equal(await tokens.get(source.id), "refresh-token");
  assert.equal(completed, 1);
});

test("Google reconnect binds the authorization code to a fresh PKCE verifier", async () => {
  const temples = new MemoryTempleRepository();
  const source = temple();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let authorizeOptions: any;
  let exchangeOptions: any;
  const service = new GoogleLoginService(
    config, temples, tokens, { completeGoogleSetup: async (value: Temple) => value } as never,
    () => ({
      generateAuthUrl: (options?: any) => {
        authorizeOptions = options;
        return `https://accounts.example/authorize?state=${encodeURIComponent(String(options.state))}`;
      },
      getToken: async (options) => { exchangeOptions = options; return { tokens: { refresh_token: "refresh-token" } }; },
      setCredentials: () => undefined,
    }),
    async () => source.ownerEmail,
  );

  const state = stateFrom(service, source);
  assert.equal(authorizeOptions.code_challenge_method, "S256");
  assert.deepEqual(authorizeOptions.scope, [
    "openid",
    "email",
    "https://www.googleapis.com/auth/drive.file",
  ]);
  assert.equal(authorizeOptions.include_granted_scopes, undefined);
  assert.doesNotMatch(state, /temple-login|-1001/);
  await service.complete("authorization-code", state);
  assert.equal(exchangeOptions.code, "authorization-code");
  assert.equal(
    createHash("sha256").update(exchangeOptions.codeVerifier).digest("base64url"),
    authorizeOptions.code_challenge,
  );
});

test("disconnect revokes Google authorization before deleting the encrypted token", async () => {
  const temples = new MemoryTempleRepository();
  const source = temple();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  await tokens.put(source.id, "refresh-token");
  let revokedBody = "";
  const service = new GoogleLoginService(
    config, temples, tokens, {} as never, oauthFactory(), async () => source.ownerEmail,
    async (_url, init) => {
      revokedBody = String(init?.body);
      return new Response(null, { status: 200 });
    },
  );

  await service.disconnect(source.id);
  assert.match(revokedBody, /token=refresh-token/);
  assert.equal(await tokens.get(source.id), undefined);
});
