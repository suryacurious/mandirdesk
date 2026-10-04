import type { Context } from "grammy";
import type { ConversationFlavor } from "@grammyjs/conversations";
import type { AppDependencies } from "../dependencies";
import type { ReceiptDraft, Temple } from "../types/receipt";
import { commandPanelKeyboard, draftKeyboard, googleAuthorizationKeyboard, settingsKeyboard, statusKeyboard } from "./interactions/keyboards";
import { commandPanelText, formatDraft, formatReceipt, formatStatus, queryAnswerForTelegram, settingsText, sheetOperationFailure } from "./interactions/messages";
import { GoogleAuthorizationRequiredError, GoogleSheetNotFoundError } from "../types/integrations";
import { CONVERSATIONS, type ConversationName } from "./interactions/registry";
import { parseReceiptPayload } from "../platform/qr";
import { VaultUnavailableError } from "../platform/google/token-vault";

export type AppContext = Context & ConversationFlavor<Context>;
type ReplyOptions = NonNullable<Parameters<Context["reply"]>[1]>;

export class BotContext {
  protected constructor(readonly raw: AppContext, protected readonly deps: AppDependencies) { }

  static from(raw: AppContext, deps: AppDependencies): BotContext {
    if (raw.chat?.type === "group" || raw.chat?.type === "supergroup") return new GroupContext(raw, deps);
    if (raw.chat?.type === "private") return new PrivateContext(raw, deps);
    return new BotContext(raw, deps);
  }

  get chatId(): string { return String(this.raw.chat?.id ?? ""); }
  get userId(): string { return String(this.raw.from?.id ?? ""); }

  reply(text: string, options: ReplyOptions = {}): Promise<unknown> {
    const messageId = this.raw.msg?.message_id;
    return this.raw.reply(text, {
      ...options,
      ...(messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {}),
    });
  }

  forceReply(text: string): Promise<unknown> { return this.reply(text, { reply_markup: { force_reply: true, selective: true } }); }

  async isGroupAdmin(): Promise<boolean> {
    const id = this.raw.from?.id;
    if (!id || (this.raw.chat?.type !== "group" && this.raw.chat?.type !== "supergroup")) return false;
    try {
      const admins = await this.raw.getChatAdministrators();
      return admins.some((member) => member.user.id === id && (member.status === "administrator" || member.status === "creator"));
    } catch { return false; }
  }

  async canManage(draft: ReceiptDraft): Promise<boolean> { return draft.createdByUserId === this.userId || this.isGroupAdmin(); }
}

export class GroupContext extends BotContext {
  async temple(): Promise<Temple | undefined> { return this.deps.registration.findByGroup(this.chatId); }

  async help(): Promise<unknown> {
    const [temple, admin] = await Promise.all([this.temple(), this.isGroupAdmin()]);
    await this.deps.commandMenu.clearMemberOverride(this.chatId, this.userId).catch((error: unknown) => {
      console.error("Telegram member command menu refresh failed", error instanceof Error ? error.message : "unknown error");
    });
    if (!temple) {
      await this.deps.commandMenu.syncGroup(this.chatId, "unregistered").catch((error: unknown) => {
        console.error("Telegram command menu refresh failed", error instanceof Error ? error.message : "unknown error");
      });
      const commands = [
        "MandirDesk records temple receipts from this Telegram group, keeps them in a Google Sheets ledger, and creates a private QR receipt link.",
        "",
        "/help — show this guide",
      ];
      if (admin) commands.push("/register — create the temple ledger when you are ready");
      else commands.push("A group administrator can register the temple when the group is ready.");
      return this.reply(commands.join("\n"));
    }
    let connected = false;
    try {
      connected = Boolean(temple.sheetId && await this.deps.googleTokens.get(temple.id));
      if (connected) await this.deps.googleAccess.verify(temple);
    }
    catch (error) {
      if (error instanceof VaultUnavailableError) return this.reply("Credential storage is temporarily unavailable. Please try again shortly.");
      if (error instanceof GoogleSheetNotFoundError) await this.deps.googleTokens.delete(temple.id);
      connected = false;
    }
    const state = connected ? "connected" : "locked";
    await this.deps.commandMenu.syncGroup(this.chatId, state).catch((error: unknown) => {
      console.error("Telegram command menu refresh failed", error instanceof Error ? error.message : "unknown error");
    });
    if (!connected) return this.reply(admin
      ? "Google or the configured Sheet is unavailable. Restore access if needed, then run /reconnect with the configured administrator account."
      : "MandirDesk is locked until reauthorized. Ask your group administrator to run /reconnect.");
    const commands = [
      "/adddetails — guided receipt entry",
      "/addphoto — read a receipt photo",
      "/status — daily and all-time totals",
      "/query — ask about the complete ledger",
      "/help — show this guide",
    ];
    if (admin) commands.push("/settings — receipt fields and sheet settings");
    return this.reply(commands.join("\n"));
  }

  async replaceConversation(name: ConversationName, ...args: unknown[]): Promise<void> {
    for (const conversation of CONVERSATIONS) await this.raw.conversation.exit(conversation);
    await this.raw.conversation.enter(name, ...args);
  }

  async register(): Promise<unknown> {
    if (!(await this.isGroupAdmin())) return this.reply("Only current Telegram group admins can register this group.");
    if (await this.temple()) return this.reply("This group is already registered.");
    return this.replaceConversation("register");
  }

  async reconnect(): Promise<unknown> {
    if (!(await this.isGroupAdmin())) return this.reply("Ask a group administrator to reconnect Google.");
    const temple = await this.temple();
    if (!temple) return this.reply("Register this group before connecting Google.");
    return this.reply(`Connect the configured Google account: ${temple.ownerEmail}`, {
      reply_markup: googleAuthorizationKeyboard(this.deps.googleConnection.authorizationUrl(temple, this.userId)),
    });
  }

  async disconnect(): Promise<unknown> {
    if (!(await this.isGroupAdmin())) return this.reply("Only current Telegram group admins can disconnect Google.");
    const temple = await this.temple();
    if (!temple) return this.reply("This group is not registered.");
    await this.deps.googleConnection.disconnect(temple.id);
    return this.reply(commandPanelText("locked", true), { reply_markup: commandPanelKeyboard("locked", true)! });
  }

  async addDetails(): Promise<unknown> {
    if (!(await this.temple())) return this.reply("This group is not registered.");
    await this.deps.drafts.deleteActiveForUser(this.chatId, this.userId);
    return this.replaceConversation("details");
  }

  async addPhoto(): Promise<unknown> {
    if (!(await this.temple())) return this.reply("This group is not registered.");
    await this.deps.drafts.deleteActiveForUser(this.chatId, this.userId);
    return this.replaceConversation("photo");
  }

  async status(): Promise<unknown> {
    const temple = await this.temple();
    if (!temple) return this.reply("This group is not registered.");
    const report = await this.deps.statusReport.build(temple.id);
    return this.reply(formatStatus(report), { parse_mode: "HTML", reply_markup: statusKeyboard(report.days) });
  }

  async query(question: string): Promise<unknown> {
    const temple = await this.temple();
    if (!temple) return this.reply("This group is not registered.");
    if (!question.trim()) return this.replaceConversation("query");
    await this.raw.replyWithChatAction("typing").catch(() => undefined);
    try {
      const answer = await this.deps.ledgerQuery.answer(temple, question);
      const rendered = queryAnswerForTelegram(answer);
      return this.reply(rendered.html, { parse_mode: "HTML" }).catch(() => this.reply(rendered.plain));
    } catch (error) {
      console.error("Ledger query failed", error instanceof Error ? error.message : "unknown error");
      return this.reply(sheetOperationFailure(error, "I couldn't query the ledger right now. Please try again."));
    }
  }

  async settings(): Promise<unknown> {
    if (!(await this.isGroupAdmin())) return this.reply("Only current Telegram group admins can change settings.");
    const temple = await this.temple();
    if (!temple) return this.reply("This group is not registered.");
    const configured = this.deps.groupFields.withResolvedSchema(temple);
    return this.reply(settingsText(configured), { parse_mode: "HTML", reply_markup: settingsKeyboard(configured) });
  }

  async showDraft(draft: ReceiptDraft): Promise<unknown> {
    return this.reply(formatDraft(draft), { parse_mode: "HTML", reply_markup: draftKeyboard(draft) });
  }
}

export class PrivateContext extends BotContext {
  async start(): Promise<unknown> {
    const payload = typeof this.raw.match === "string" ? this.raw.match.trim() : "";
    if (!payload) return this.reply(
      "Welcome to MandirDesk.\n\nScan a MandirDesk receipt QR or open its receipt link to view the receipt here.",
    );
    const parsed = parseReceiptPayload(payload);
    if (!parsed) return this.reply("This receipt link is invalid.");
    let token: string | undefined;
    try { token = await this.deps.googleTokens.get(parsed.templeId); }
    catch (error) {
      if (error instanceof VaultUnavailableError) {
        return this.reply("Credential storage is temporarily unavailable. Please try again shortly.");
      }
      throw error;
    }
    if (!token) return this.reply("Receipt access is locked. Ask the group administrator to reauthorize Google.");
    const temple = await this.deps.temples.findById(parsed.templeId);
    if (!temple) return this.reply("This receipt could not be found.");
    try { await this.deps.googleAccess.verify(temple); }
    catch (error) {
      if (error instanceof GoogleSheetNotFoundError) await this.deps.googleTokens.delete(temple.id);
      return this.reply(error instanceof GoogleAuthorizationRequiredError
        ? "Receipt access is locked. Ask the group administrator to run /reconnect."
        : "Receipt access is locked because the configured Google Sheet is unavailable. Ask the group administrator to restore access and reconnect.");
    }
    const delivered = await this.deps.receiptDelivery.deliver(parsed.templeId, parsed.receiptCode, this.chatId);
    if (!delivered) return this.reply("This receipt could not be found.");
    return this.reply(formatReceipt(delivered.temple, delivered.receipt), { parse_mode: "HTML" });
  }
}
