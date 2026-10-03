import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Collection } from "mongodb";
import type { GoogleTokenVault } from "../services/contracts.js";
import type { MongoDatabase } from "../storage/mongo.js";

export interface EncryptedGoogleToken {
  _id: string;
  version: 1;
  iv: string;
  ciphertext: string;
  authTag: string;
  updatedAt: Date;
}

export interface EncryptedGoogleTokenStore {
  get(templeId: string): Promise<EncryptedGoogleToken | undefined>;
  put(document: EncryptedGoogleToken): Promise<void>;
  delete(templeId: string): Promise<void>;
}

export class VaultUnavailableError extends Error {
  constructor(message = "The credential vault is temporarily unavailable") {
    super(message);
    this.name = "VaultUnavailableError";
  }
}

/** Mongo contains only ciphertext; the encryption key remains a Vercel Secret. */
export class MongoEncryptedGoogleTokenStore implements EncryptedGoogleTokenStore {
  constructor(private readonly database: MongoDatabase, private readonly collectionName: string) {}

  private async collection(): Promise<Collection<EncryptedGoogleToken>> {
    return (await this.database.db()).collection<EncryptedGoogleToken>(this.collectionName);
  }

  async get(templeId: string): Promise<EncryptedGoogleToken | undefined> {
    return (await (await this.collection()).findOne({ _id: templeId })) ?? undefined;
  }

  async put(document: EncryptedGoogleToken): Promise<void> {
    await (await this.collection()).replaceOne({ _id: document._id }, document, { upsert: true });
  }

  async delete(templeId: string): Promise<void> {
    await (await this.collection()).deleteOne({ _id: templeId });
  }
}

/** A fresh instance is created with each application/request; it holds no token cache. */
export class EncryptedGoogleTokenVault implements GoogleTokenVault {
  private readonly key: Buffer;

  constructor(private readonly store: EncryptedGoogleTokenStore, encryptionKey: string) {
    this.key = Buffer.from(encryptionKey, "base64");
    if (this.key.length !== 32) throw new Error("Google token encryption key must decode to exactly 32 bytes");
  }

  async get(templeId: string): Promise<string | undefined> {
    try {
      const document = await this.store.get(templeId);
      if (!document) return undefined;
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(document.iv, "base64"));
      decipher.setAAD(Buffer.from(templeId));
      decipher.setAuthTag(Buffer.from(document.authTag, "base64"));
      return Buffer.concat([
        decipher.update(Buffer.from(document.ciphertext, "base64")),
        decipher.final(),
      ]).toString("utf8");
    } catch (error) {
      if (error instanceof VaultUnavailableError) throw error;
      throw new VaultUnavailableError();
    }
  }

  async put(templeId: string, refreshToken: string): Promise<void> {
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", this.key, iv);
      cipher.setAAD(Buffer.from(templeId));
      const ciphertext = Buffer.concat([cipher.update(refreshToken, "utf8"), cipher.final()]);
      await this.store.put({
        _id: templeId,
        version: 1,
        iv: iv.toString("base64"),
        ciphertext: ciphertext.toString("base64"),
        authTag: cipher.getAuthTag().toString("base64"),
        updatedAt: new Date(),
      });
    } catch (error) {
      if (error instanceof VaultUnavailableError) throw error;
      throw new VaultUnavailableError();
    }
  }

  async delete(templeId: string): Promise<void> {
    try { await this.store.delete(templeId); }
    catch { throw new VaultUnavailableError(); }
  }
}

export class MemoryGoogleTokenVault implements GoogleTokenVault {
  readonly tokens = new Map<string, string>();
  async get(templeId: string): Promise<string | undefined> { return this.tokens.get(templeId); }
  async put(templeId: string, refreshToken: string): Promise<void> { this.tokens.set(templeId, refreshToken); }
  async delete(templeId: string): Promise<void> { this.tokens.delete(templeId); }
}
