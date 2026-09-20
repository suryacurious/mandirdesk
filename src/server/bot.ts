import type { IncomingMessage, ServerResponse } from "node:http";
import { webhookCallback } from "grammy";
import { loadConfig } from "../load-config.js";
import { createApplication } from "../services/container.js";
import { createBot } from "../telegram/index.js";

const config = loadConfig();
const app = createApplication(config);
const bot = createBot(app.deps);
const serveWebhook = webhookCallback(bot, "http", { timeoutMilliseconds: 290_000 });
let indexes: Promise<void> | undefined;

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" });
    response.end();
    return;
  }
  if (request.headers["x-telegram-bot-api-secret-token"] !== config.telegram.webhookSecret) {
    response.writeHead(401);
    response.end();
    return;
  }
  indexes ??= app.database.ensureIndexes();
  await indexes;
  await serveWebhook(request, response);
}
