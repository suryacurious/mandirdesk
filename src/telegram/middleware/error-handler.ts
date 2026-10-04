import { GrammyError, HttpError, type Bot } from "grammy";
import type { AppContext } from "../context";

const COMPLETED_INTERACTION_ERRORS = [
  "query is too old and response timeout expired or query ID is invalid",
  "message is not modified",
] as const;

/** Telegram returns these errors when an already-completed UI action is replayed. */
export function isCompletedInteractionError(error: unknown): boolean {
  const pending: unknown[] = [error];
  const visited = new Set<unknown>();
  while (pending.length > 0) {
    const candidate = pending.shift();
    if (!candidate || visited.has(candidate)) continue;
    visited.add(candidate);
    const message = candidate instanceof Error ? candidate.message : typeof candidate === "string" ? candidate : "";
    if (COMPLETED_INTERACTION_ERRORS.some((part) => message.includes(part))) return true;
    if (typeof candidate === "object") {
      const nested = candidate as { error?: unknown; cause?: unknown; description?: unknown };
      pending.push(nested.error, nested.cause, nested.description);
    }
  }
  return false;
}

export function registerErrorHandler(bot: Bot<AppContext>): void {
  bot.catch((error) => {
    const cause = error.error;
    if (isCompletedInteractionError(cause)) {
      console.info("Ignored replayed Telegram interaction");
      return;
    }
    if (cause instanceof GrammyError) console.error("Telegram API error", cause.description);
    else if (cause instanceof HttpError) console.error("Telegram transport error", cause.message);
    else console.error("Bot update failed", cause instanceof Error ? cause.message : "unknown error");
  });
}
