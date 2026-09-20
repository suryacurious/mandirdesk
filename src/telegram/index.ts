import { Bot, GrammyError, HttpError, type Context } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import { apiThrottler } from "@grammyjs/transformer-throttler";
import {
  conversations, type ConversationData, type ConversationFlavor, type VersionedState,
} from "@grammyjs/conversations";
import type { BotDependencies } from "./dependencies.js";
import type { AppContext } from "./context.js";
import { conversationMiddleware } from "./conversations.js";
import { commands } from "./commands.js";
import { callbacks } from "./callbacks.js";

export function createBot(deps: BotDependencies, botInfo?: UserFromGetMe): Bot<AppContext> {
  const bot = new Bot<AppContext>(deps.config.telegram.botToken, { ...(botInfo ? { botInfo } : {}) });
  bot.api.config.use(apiThrottler());

  bot.use(conversations<Context, Context>({
    storage: {
      type: "key",
      version: 1,
      getStorageKey: (ctx) => ctx.chat?.id !== undefined && ctx.from?.id !== undefined ? `${ctx.chat.id}:${ctx.from.id}` : undefined,
      adapter: {
        read: async (key): Promise<VersionedState<ConversationData> | undefined> => {
          return await deps.conversations.read(key) as VersionedState<ConversationData> | undefined;
        },
        write: (key, state) => deps.conversations.write(key, state),
        delete: (key) => deps.conversations.delete(key),
      },
    },
  }));
  for (const middleware of conversationMiddleware(deps)) bot.use(middleware);
  bot.use(commands(deps));
  bot.use(callbacks(deps));

  bot.catch((error) => {
    const cause = error.error;
    if (cause instanceof GrammyError) console.error("Telegram API error", cause.description);
    else if (cause instanceof HttpError) console.error("Telegram transport error", cause.message);
    else console.error("Bot update failed", cause instanceof Error ? cause.message : "unknown error");
  });
  return bot;
}
