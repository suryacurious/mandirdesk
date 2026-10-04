import assert from "node:assert/strict";
import test from "node:test";
import { GoogleConnection, MenuRefreshingGoogleTokenVault } from "../../../src/features/registration/google-connection";
import { GoogleSheetNotFoundError, type GoogleAuthorization, type GoogleAuthorizationResult } from "../../../src/types/integrations";
import { MemoryGoogleTokenVault, MemoryTempleRepository } from "../../support/fakes";
import { templeFixture } from "../../support/fixtures";

function authorization(result: GoogleAuthorizationResult) {
  const revoked: string[] = [];
  const fake: GoogleAuthorization = {
    authorizationUrl: () => "https://accounts.example/authorize?state=sealed-state",
    exchange: async () => result,
    revoke: async (token) => { revoked.push(token); },
  };
  return { fake, revoked };
}

test("Google reconnect rejects a different account without saving its token", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let completed = 0;
  const oauth = authorization({
    templeId: source.id, groupChatId: source.groupChatId,
    email: "intruder@example.com", refreshToken: "refresh-token",
  });
  const service = new GoogleConnection(
    temples, tokens,
    { completeGoogleSetup: async () => { completed += 1; return source; } } as never,
    oauth.fake,
  );

  await assert.rejects(service.complete("code", "state"), /configured administrator account/);
  assert.equal(await tokens.get(source.id), undefined);
  assert.equal(completed, 0);
});

test("Google reconnect saves the matching account token and reuses setup", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let completed = 0;
  const oauth = authorization({
    templeId: source.id, groupChatId: source.groupChatId,
    email: " OWNER@example.com ", refreshToken: "refresh-token",
  });
  const service = new GoogleConnection(
    temples, tokens,
    { completeGoogleSetup: async () => { completed += 1; return source; } } as never,
    oauth.fake,
  );

  assert.match(service.authorizationUrl(source, "42"), /state=sealed-state/);
  const result = await service.complete("code", "state");
  assert.equal(result.sheetId, "sheet-1");
  assert.equal(await tokens.get(source.id), "refresh-token");
  assert.equal(completed, 1);
});

test("Google reconnect replaces a configured Sheet that no longer exists", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  source.sheetId = "missing-sheet";
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let verifyCount = 0;
  let replacementCount = 0;
  const oauth = authorization({
    templeId: source.id, groupChatId: source.groupChatId,
    email: source.ownerEmail, refreshToken: "refresh-token",
  });
  const service = new GoogleConnection(
    temples,
    tokens,
    {
      completeGoogleSetup: async () => source,
      replaceGoogleSetup: async () => {
        replacementCount += 1;
        source.sheetId = "replacement-sheet";
        return source;
      },
    } as never,
    oauth.fake,
    { verify: async () => { if (verifyCount++ === 0) throw new GoogleSheetNotFoundError(); } },
  );

  const result = await service.complete("code", "state");

  assert.equal(result.sheetId, "replacement-sheet");
  assert.equal(replacementCount, 1);
  assert.equal(verifyCount, 2);
  assert.equal(await tokens.get(source.id), "refresh-token");
});

test("Google reconnect replaces a missing legacy Sheet when folder backfill finds the 404", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  delete source.driveFolderId;
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  let replacementCount = 0;
  const oauth = authorization({
    templeId: source.id, groupChatId: source.groupChatId,
    email: source.ownerEmail, refreshToken: "refresh-token",
  });
  const service = new GoogleConnection(
    temples,
    tokens,
    {
      completeGoogleSetup: async () => { throw new GoogleSheetNotFoundError(); },
      replaceGoogleSetup: async () => {
        replacementCount += 1;
        source.sheetId = "replacement-sheet";
        source.driveFolderId = "replacement-folder";
        return source;
      },
    } as never,
    oauth.fake,
    { verify: async () => undefined },
  );

  const result = await service.complete("code", "state");

  assert.equal(result.sheetId, "replacement-sheet");
  assert.equal(result.driveFolderId, "replacement-folder");
  assert.equal(replacementCount, 1);
});

test("disconnect revokes Google authorization before deleting its stored token", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const tokens = new MemoryGoogleTokenVault();
  await tokens.put(source.id, "refresh-token");
  const oauth = authorization({ templeId: source.id, groupChatId: source.groupChatId });
  const service = new GoogleConnection(temples, tokens, {} as never, oauth.fake);

  await service.disconnect(source.id);
  assert.deepEqual(oauth.revoked, ["refresh-token"]);
  assert.equal(await tokens.get(source.id), undefined);
});

test("failed Google revocation retains the stored token", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  const tokens = new MemoryGoogleTokenVault();
  await tokens.put(source.id, "refresh-token");
  const oauth = authorization({ templeId: source.id, groupChatId: source.groupChatId });
  oauth.fake.revoke = async () => { throw new Error("Google unavailable"); };
  const service = new GoogleConnection(temples, tokens, {} as never, oauth.fake);

  await assert.rejects(service.disconnect(source.id), /Google unavailable/);
  assert.equal(await tokens.get(source.id), "refresh-token");
});

test("every stored-token change refreshes the group command lock", async () => {
  const temples = new MemoryTempleRepository();
  const source = templeFixture();
  await temples.create(source);
  const stored = new MemoryGoogleTokenVault();
  const states: string[] = [];
  const vault = new MenuRefreshingGoogleTokenVault(stored, temples, {
    syncGroup: async (_group, state) => { states.push(state); },
    clearMemberOverride: async () => undefined,
  });

  await vault.put(source.id, "token");
  await vault.delete(source.id);

  assert.deepEqual(states, ["connected", "locked"]);
});
