import type { IncomingMessage, ServerResponse } from "node:http";
import { Api } from "grammy";
import { loadConfig } from "../config";
import { createApplication } from "../app";
import { commandPanelKeyboard } from "../telegram/interactions/keyboards";
import { commandPanelText } from "../telegram/interactions/messages";

const config = loadConfig();

function page(title: string, message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — MandirDesk</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff9eb;color:#173638;font:16px/1.6 system-ui}main{max-width:34rem;padding:2rem;text-align:center}h1{color:#063f43}</style></head><body><main><h1>${title}</h1><p>${message}</p><p>You can close this page and return to Telegram.</p></main></body></html>`;
}

function safeOAuthFailure(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  return error.message
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]")
    .slice(0, 300);
}

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const app = createApplication(config);
  const telegram = new Api(config.telegram.botToken);
  try {
      const url = new URL(request.url ?? "/", config.app.baseUrl);
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state) throw new Error("Google did not return a valid authorization response");
      const temple = await app.deps.googleConnection.complete(code, state);
      await telegram.sendMessage(
        temple.groupChatId,
        `✅ Google authorization completed for ${temple.ownerEmail}.\n\n${commandPanelText("connected", false)}`,
        { reply_markup: commandPanelKeyboard("connected", false)! },
      ).catch(() => undefined);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(page("Authorization complete", "MandirDesk can now access this group’s ledger."));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Authorization failed";
    console.error("Google OAuth callback failed", safeOAuthFailure(error));
    response.writeHead(400, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(page("Authorization failed", message.replace(/[<>&]/g, "")));
  }
}
