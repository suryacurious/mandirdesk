import { GrammyError, HttpError, type Bot } from "grammy";
import type { AppContext } from "../context";

export function registerErrorHandler(bot: Bot<AppContext>): void {
  bot.catch((error) => {
    const cause = error.error;
    if (cause instanceof GrammyError) console.error("Telegram API error", cause.description);
    else if (cause instanceof HttpError) console.error("Telegram transport error", cause.message);
    else console.error("Bot update failed", cause instanceof Error ? cause.message : "unknown error");
  });
}
