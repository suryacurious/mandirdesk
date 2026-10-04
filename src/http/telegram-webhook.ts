import type { IncomingMessage, ServerResponse } from "node:http";
import { webhookCallback } from "grammy";
import { loadConfig } from "../config";
import { createApplication } from "../app";
import { createBot } from "../telegram/bot";
import { isCompletedInteractionError } from "../telegram/middleware/error-handler";

const config = loadConfig();
let indexesReady: Promise<void> | undefined;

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
  const app = createApplication(config);
  const bot = createBot(app.deps);
  const serveWebhook = webhookCallback(bot, "http", { timeoutMilliseconds: 290_000 });
  try {
    indexesReady ??= app.database.ensureIndexes(config.mongo.collections).catch((error: unknown) => {
      indexesReady = undefined;
      throw error;
    });
    await indexesReady;
    await serveWebhook(request, response);
  } catch (error) {
    // Never let framework error objects reach the platform logger: grammY's
    // BotError contains the full context, including the API client token.
    const completedInteraction = isCompletedInteractionError(error);
    if (completedInteraction) console.info("Acknowledged replayed Telegram interaction");
    else console.error("Telegram webhook failed", error instanceof Error ? error.message : "unknown error");
    if (!response.headersSent) response.writeHead(completedInteraction ? 200 : 500);
    if (!response.writableEnded) response.end();
  }
}
