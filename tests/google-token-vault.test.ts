import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import {
  EncryptedGoogleTokenVault,
  VaultUnavailableError,
  type EncryptedGoogleToken,
  type EncryptedGoogleTokenStore,
} from "../src/integrations/google-token-vault.js";

class MemoryEncryptedStore implements EncryptedGoogleTokenStore {
  readonly documents = new Map<string, EncryptedGoogleToken>();
  async get(templeId: string): Promise<EncryptedGoogleToken | undefined> { return this.documents.get(templeId); }
  async put(document: EncryptedGoogleToken): Promise<void> { this.documents.set(document._id, { ...document }); }
  async delete(templeId: string): Promise<void> { this.documents.delete(templeId); }
}

const key = (): string => randomBytes(32).toString("base64");

test("encrypted Google token vault never stores plaintext and isolates ciphertext by temple", async () => {
  const store = new MemoryEncryptedStore();
  const vault = new EncryptedGoogleTokenVault(store, key());
  await vault.put("temple-a", "refresh-token-a");
  await vault.put("temple-b", "refresh-token-b");

  assert.equal(await vault.get("temple-a"), "refresh-token-a");
  assert.equal(await vault.get("temple-b"), "refresh-token-b");
  assert.doesNotMatch(JSON.stringify(store.documents.get("temple-a")), /refresh-token-a/);
  assert.equal(await vault.get("temple-a-other"), undefined);
});

test("encrypted Google token vault fails closed for tampered ciphertext", async () => {
  const store = new MemoryEncryptedStore();
  const vault = new EncryptedGoogleTokenVault(store, key());
  await vault.put("temple", "refresh-token");
  store.documents.get("temple")!.ciphertext = Buffer.from("tampered").toString("base64");
  await assert.rejects(vault.get("temple"), VaultUnavailableError);
});
