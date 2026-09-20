import type { IncomingMessage, ServerResponse } from "node:http";
import { loadMongoConfig } from "../src/load-config.js";
import { MongoDatabase } from "../src/storage/mongo.js";

const database = new MongoDatabase(loadMongoConfig());

export default async function handler(_request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    await database.ping();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  } catch {
    response.writeHead(503, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: false }));
  }
}
