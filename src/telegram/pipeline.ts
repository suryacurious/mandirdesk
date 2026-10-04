import type { Bot, Transformer } from "grammy";
import type { AppContext } from "./context";
import type { AppDependencies } from "../dependencies";
import { persistentConversations } from "./conversation-store";
import { conversationMiddleware } from "./interactions/registry";
import { requireAllowedAction } from "./middleware/access-control";
import { registerErrorHandler } from "./middleware/error-handler";
import { refreshMemberCommandMenu } from "./middleware/refresh-command-menu";
import { resetActiveConversation } from "./middleware/reset-active-conversation";
import { callbacks } from "./routes/buttons";
import { commands } from "./routes/commands";
import { registerMemberEvents, registerSystemEvents } from "./routes/events";

export const TELEGRAM_PIPELINE = [
  "system-events",
  "access-control",
  "refresh-command-menu",
  "reset-active-conversation",
  "persistent-conversation-storage",
  "conversation-registry",
  "member-events",
  "commands",
  "buttons",
  "error-handler",
] as const;

/** Registers Telegram processing in its behavior-sensitive execution order. */
export function registerTelegramPipeline(bot: Bot<AppContext>, deps: AppDependencies, apiTransformer?: Transformer): void {
  registerSystemEvents(bot, deps);
  bot.use(requireAllowedAction(deps));
  bot.use(refreshMemberCommandMenu(deps));
  bot.use(resetActiveConversation(deps));
  bot.use(persistentConversations(deps, apiTransformer));
  for (const middleware of conversationMiddleware(deps)) bot.use(middleware);
  registerMemberEvents(bot, deps);
  bot.use(commands(deps));
  bot.use(callbacks(deps));
  registerErrorHandler(bot);
}
