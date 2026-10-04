import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { GoogleAccessChecker } from "../platform/google/access-check";
import { loadConfig } from "../config";
import { MongoDatabase, MongoTempleRepository } from "../platform/mongo/stores";
import { EncryptedGoogleTokenVault, MongoEncryptedGoogleTokenStore } from "../platform/google/token-vault";

const config = loadConfig();

function hasValidHealthSecret(request: IncomingMessage): boolean {
  const supplied = request.headers["x-mandirdesk-health-secret"];
  if (typeof supplied !== "string") return false;
  const actual = Buffer.from(config.telegram.webhookSecret);
  const candidate = Buffer.from(supplied);
  return actual.length === candidate.length && timingSafeEqual(actual, candidate);
}

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const database = new MongoDatabase(config.mongo);
  try {
    await database.ping();
    const url = new URL(request.url ?? "/", config.app.baseUrl);
    if (url.searchParams.get("fullAccessCheck") === "true") {
      if (!hasValidHealthSecret(request)) {
        response.writeHead(401, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ ok: false }));
        return;
      }
      const names = config.mongo.collections;
      const temples = await new MongoTempleRepository(database, names.temples).list();
      const tokens = new EncryptedGoogleTokenVault(
        new MongoEncryptedGoogleTokenStore(database, names.googleTokens),
        config.vault.encryptionKey,
      );
      let connected: { refreshToken: string; driveFolderId: string } | undefined;
      for (const temple of temples) {
        if (!temple.driveFolderId) continue;
        const refreshToken = await tokens.get(temple.id);
        if (refreshToken) { connected = { refreshToken, driveFolderId: temple.driveFolderId }; break; }
      }
      if (!connected) throw new Error("No connected Google group is available for the full access check");
      await new GoogleAccessChecker(config.google).verify(connected.refreshToken, connected.driveFolderId);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true, checks: { mongo: true, google: true } }));
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  } catch (error) {
    console.error("Health check failed:", error instanceof Error ? error.message : "Unknown error");
    response.writeHead(503, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: false }));
  } finally {
    await database.close().catch(() => undefined);
  }
}
