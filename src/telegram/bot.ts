import { Bot, type Transformer } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import { apiThrottler } from "@grammyjs/transformer-throttler";
import type { AppDependencies } from "../dependencies";
import type { AppContext } from "./context";
import { registerTelegramPipeline } from "./pipeline";

export function createBot(deps: AppDependencies, botInfo?: UserFromGetMe, apiTransformer?: Transformer): Bot<AppContext> {
  const bot = new Bot<AppContext>(deps.config.telegram.botToken, { ...(botInfo ? { botInfo } : {}) });
  bot.api.config.use(apiThrottler());
  if (apiTransformer) bot.api.config.use(apiTransformer);

  registerTelegramPipeline(bot, deps, apiTransformer);
  return bot;
}
