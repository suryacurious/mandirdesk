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
import { administratorInviteUrl, isAdministratorStatus, requireAllowedAction, requireBotAdministrator } from "./group-access.js";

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
    const wasAdministrator = isAdministratorStatus(previous);
    const isAdministrator = isAdministratorStatus(current);
    const isPresent = current === "member" || current === "restricted" || isAdministrator;

    if (isAdministrator && !wasAdministrator) {
      const temple = await deps.temples.findByGroupChatId(String(ctx.chat.id));
      const connected = temple?.sheetId && await deps.googleTokens.get(temple.id);
      if (temple) {
        if (connected) await deps.commandMenu.syncTemple(String(ctx.chat.id));
        else await deps.commandMenu.syncLocked(String(ctx.chat.id));
      } else await deps.commandMenu.syncUnregistered(String(ctx.chat.id));
      await ctx.reply(temple
        ? connected
          ? "✅ MandirDesk is ready. Use /help to see the available commands."
          : "✅ MandirDesk is ready for authorization. A group administrator can run /reconnect."
        : "✅ MandirDesk is ready. Use /help to learn how it works. A group administrator can use /register when the group is ready to create its ledger.");
      return;
    }

    const wasAbsent = previous === "left" || previous === "kicked";
    if (!deps.config.telegram.requireBotAdmin && wasAbsent && isPresent) {
      await ctx.reply("Welcome to MandirDesk. Use /help to learn how it works and see the commands available in this group.");
      return;
    }

    if (deps.config.telegram.requireBotAdmin && isPresent && !isAdministrator) {
      const text = wasAdministrator
        ? "MandirDesk has been paused because it is no longer a group administrator. Promote it again to resume commands and receipt flows."
        : "Welcome to MandirDesk. Make the bot a group administrator before using commands or receipt flows. No extra permissions are required.";
      await ctx.reply(text, {
        reply_markup: { inline_keyboard: [[{
          text: "Add MandirDesk as admin",
          url: administratorInviteUrl(deps.config.telegram.botUsername),
        }]] },
      }).catch((error: unknown) => {
        console.error("Telegram administrator instructions could not be sent", error instanceof Error ? error.message : "unknown error");
      });
    }
  });

  bot.use(requireBotAdministrator(deps));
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
