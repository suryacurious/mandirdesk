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
import { requireAllowedAction } from "./group-access.js";

export function groupAdmissionMessage(registered: boolean, connected: boolean): string {
  if (!registered) return "✅ MandirDesk is ready. A group administrator can use /register to set up this group.";
  if (!connected) return "✅ MandirDesk is ready for authorization. A group administrator can run /reconnect.";
  return "✅ MandirDesk is ready. Use /help to see the available commands.";
}

export function isReplacingFlowCommand(text: string, botUsername: string): boolean {
  const command = text.trim().split(/\s+/, 1)[0]?.toLowerCase();
  const username = botUsername.replace(/^@/, "").toLowerCase();
  return ["register", "reconnect", "adddetails", "addphoto", "query"].some((name) =>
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
    const temple = await deps.temples.findByGroupChatId(newGroupChatId);
    const connected = temple?.sheetId && await deps.googleTokens.get(temple.id);
    if (connected) await deps.commandMenu.syncTemple(newGroupChatId);
    else await deps.commandMenu.syncLocked(newGroupChatId);
  });

  bot.on("my_chat_member", async (ctx) => {
    const chatType = ctx.chat.type;
    if (chatType !== "group" && chatType !== "supergroup") return;
    const previous = ctx.myChatMember.old_chat_member.status;
    const current = ctx.myChatMember.new_chat_member.status;
    const wasAbsent = previous === "left" || previous === "kicked";
    const isPresent = current === "member" || current === "restricted" || current === "administrator" || current === "creator";

    if (wasAbsent && isPresent) {
      const temple = await deps.temples.findByGroupChatId(String(ctx.chat.id));
      const connected = temple?.sheetId && await deps.googleTokens.get(temple.id);
      if (temple) {
        if (connected) await deps.commandMenu.syncTemple(String(ctx.chat.id));
        else await deps.commandMenu.syncLocked(String(ctx.chat.id));
      } else await deps.commandMenu.syncUnregistered(String(ctx.chat.id));
      await ctx.reply(groupAdmissionMessage(Boolean(temple), Boolean(connected)));
    }
  });

  bot.use(requireAllowedAction(deps));

  bot.use(async (ctx, next) => {
    const chatType = ctx.chat?.type;
    const user = ctx.from;
    if ((chatType === "group" || chatType === "supergroup") && ctx.chat && user) {
      try {
        await deps.commandMenu.clearMemberOverride(String(ctx.chat.id), String(user.id));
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
    await deps.commandMenu.clearMemberOverride(String(ctx.chat.id), String(member.user.id));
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
