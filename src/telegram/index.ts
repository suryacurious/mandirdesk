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

export function isReplacingFlowCommand(text: string, botUsername: string): boolean {
  const command = text.trim().split(/\s+/, 1)[0]?.toLowerCase();
  const username = botUsername.replace(/^@/, "").toLowerCase();
  return ["register", "adddetails", "addphoto"].some((name) =>
    command === `/${name}` || command === `/${name}@${username}`,
  );
}

export function createBot(deps: BotDependencies, botInfo?: UserFromGetMe): Bot<AppContext> {
  const bot = new Bot<AppContext>(deps.config.telegram.botToken, { ...(botInfo ? { botInfo } : {}) });
  bot.api.config.use(apiThrottler());

  bot.on("message:migrate_to_chat_id", async (ctx) => {
    const oldGroupChatId = String(ctx.chat.id);
    const newGroupChatId = String(ctx.msg.migrate_to_chat_id);
    await deps.groupMigration.move(oldGroupChatId, newGroupChatId);
    await deps.commandMenu.syncTemple(newGroupChatId);
  });

  bot.use(async (ctx, next) => {
    const chatType = ctx.chat?.type;
    const user = ctx.from;
    if ((chatType === "group" || chatType === "supergroup") && ctx.chat && user) {
      try {
        const [temple, member] = await Promise.all([
          deps.temples.findByGroupChatId(String(ctx.chat.id)),
          ctx.api.getChatMember(ctx.chat.id, user.id),
        ]);
        const administrator = member.status === "administrator" || member.status === "creator";
        await deps.commandMenu.syncMember(String(ctx.chat.id), String(user.id), Boolean(temple), administrator);
      } catch (error) {
        console.error("Telegram member role refresh failed", error instanceof Error ? error.message : "unknown error");
      }
    }
    await next();
  });

  // Flow-starting commands must bypass any indefinitely persisted checkpoint
  // from an earlier flow. This runs before grammY restores conversations so
  // the new command always reaches its command handler cleanly.
  bot.use(async (ctx, next) => {
    const text = ctx.msg?.text;
    if (text && ctx.chat && ctx.from && isReplacingFlowCommand(text, deps.config.telegram.botUsername)) {
      await deps.conversations.delete(`${ctx.chat.id}:${ctx.from.id}`);
    }
    await next();
  });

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
  bot.on("chat_member", async (ctx) => {
    const chatType = ctx.chat.type;
    if (chatType !== "group" && chatType !== "supergroup") return;
    const member = ctx.chatMember.new_chat_member;
    const administrator = member.status === "administrator" || member.status === "creator";
    const temple = await deps.temples.findByGroupChatId(String(ctx.chat.id));
    await deps.commandMenu.syncMember(String(ctx.chat.id), String(member.user.id), Boolean(temple), administrator);
  });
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
