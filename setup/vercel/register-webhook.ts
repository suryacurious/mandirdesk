import { Api } from "grammy";
import { loadConfig } from "../../src/load-config.js";

const appConfig = loadConfig();
const api = new Api(appConfig.telegram.botToken);
const webhookUrl = new URL("/api/bot", appConfig.app.baseUrl).toString();

await api.setWebhook(webhookUrl, {
  secret_token: appConfig.telegram.webhookSecret,
  allowed_updates: ["message", "callback_query", "chat_member", "my_chat_member"],
  drop_pending_updates: false,
});
console.log(`Webhook registered at ${webhookUrl}`);
