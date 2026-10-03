import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { GoogleAccessChecker } from "../src/integrations/google-access-checker.js";
import { loadConfig } from "../src/load-config.js";
import { MongoDatabase } from "../src/storage/mongo.js";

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
      await new GoogleAccessChecker(config.google).verify();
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
