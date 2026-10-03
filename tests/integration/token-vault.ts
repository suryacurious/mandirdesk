import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EncryptedGoogleTokenVault, MongoEncryptedGoogleTokenStore } from "../../src/integrations/google-token-vault.js";
import { readConfig } from "../../src/load-config.js";
import { MongoDatabase } from "../../src/storage/mongo.js";

const config = readConfig();
const database = new MongoDatabase(config.mongo);
const templeId = `integration-${randomBytes(8).toString("hex")}`;
const refreshToken = `integration-token-${randomBytes(16).toString("hex")}`;
const vault = new EncryptedGoogleTokenVault(
  new MongoEncryptedGoogleTokenStore(database, config.mongo.collections.googleTokens),
  randomBytes(32).toString("base64"),
);

try {
  await vault.put(templeId, refreshToken);
  assert.equal(await vault.get(templeId), refreshToken);
  const raw = await (await database.db()).collection<{ _id: string }>(config.mongo.collections.googleTokens).findOne({ _id: templeId });
  assert.ok(raw);
  assert.doesNotMatch(JSON.stringify(raw), new RegExp(refreshToken));
  await vault.delete(templeId);
  assert.equal(await vault.get(templeId), undefined);
  console.log("Encrypted Mongo token vault round-trip passed");
} finally {
  await vault.delete(templeId).catch(() => undefined);
  await database.close();
}
