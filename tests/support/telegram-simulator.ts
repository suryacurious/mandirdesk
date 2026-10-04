import type { Transformer } from "grammy";
import type { Update, UserFromGetMe } from "grammy/types";
import { readConfig } from "../../src/config";
import { createBot } from "../../src/telegram/bot";
import type { AppDependencies } from "../../src/dependencies";
import { GroupFieldResolver } from "../../src/features/settings/group-fields";
import { FieldSettings } from "../../src/features/settings/field-settings";
import { cloneSchema } from "../../src/types/receipt-fields";
import type { Receipt, ReceiptDraft, ReceiptFieldValue, Temple } from "../../src/types/receipt";

export interface TelegramAction { method: string; payload: Record<string, unknown> }

const BOT_INFO = {
  id: 999_001,
  is_bot: true,
  first_name: "MandirDesk Local",
  username: "mandirdesk_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
} as UserFromGetMe;

export class TelegramSimulator {
  readonly actions: TelegramAction[] = [];
  private readonly bot;
  private readonly config;
  private readonly conversations = new Map<string, unknown>();
  private readonly drafts = new Map<string, ReceiptDraft>();
  private readonly receipts = new Map<string, Receipt>();
  private temple: Temple | undefined;
  private connected = false;
  private updateId = 1;
  private userMessageId = 1;
  private botMessageId = 10_000;
  private readonly stableMessageIds = new Map<string, number>();
  private upgradedChat: { oldId: string; newId: string } | undefined;

  constructor() {
    this.config = structuredClone(readConfig());
    this.config.defaults.receiptFields = this.config.defaults.receiptFields.filter((field) =>
      field.key === "amount" || field.key === "paymentMode",
    );
    const intercept: Transformer = async (_previous, method, payload) => {
      this.actions.push({ method, payload: payload as Record<string, unknown> });
      const result = this.fakeApiResult(method, payload as Record<string, unknown>);
      return { ok: true, result } as never;
    };
    const deps = this.dependencies();
    this.bot = createBot(deps, BOT_INFO, intercept);
  }

  connectGoogle(): void {
    if (!this.temple) throw new Error("Register the group before connecting Google");
    this.temple.sheetId = "local-sheet";
    this.connected = true;
  }

  seedConnectedTemple(): Temple {
    this.temple = {
      id: "local-temple", groupChatId: "-1001", name: "Local Temple", ownerEmail: "admin@example.com",
      sheetId: "local-sheet", driveFolderId: "local-folder",
      schema: cloneSchema(this.config.defaults.receiptFields), createdAt: new Date(),
    };
    this.connected = true;
    return structuredClone(this.temple);
  }

  seedDraft(values: Partial<Record<string, ReceiptFieldValue>>): ReceiptDraft {
    const temple = this.temple ?? this.seedConnectedTemple();
    const now = new Date();
    const draft: ReceiptDraft = {
      id: `seed-draft-${this.drafts.size + 1}`, receiptCode: `seed-receipt-${this.drafts.size + 1}`,
      templeId: temple.id, groupChatId: temple.groupChatId, createdByUserId: "42", createdByName: "Local Admin",
      schema: cloneSchema(temple.schema.fields), data: { values: values as Record<string, ReceiptFieldValue> },
      status: "pending", createdAt: now, updatedAt: now,
    };
    this.drafts.set(draft.id, structuredClone(draft));
    return draft;
  }

  currentTemple(): Temple | undefined { return this.temple ? structuredClone(this.temple) : undefined; }
  lastUpgrade(): { oldId: string; newId: string } | undefined { return this.upgradedChat; }

  latestBotMessageId(): number | undefined {
    for (let index = this.actions.length - 1; index >= 0; index -= 1) {
      const action = this.actions[index];
      if (action?.method === "sendMessage") return Number(action.payload.__messageId);
    }
    return undefined;
  }

  async sendText(text: string): Promise<TelegramAction[]> {
    const before = this.actions.length;
    const replyTo = this.latestBotMessageId();
    const messageId = this.userMessageId++;
    const command = text.trim().split(/\s+/, 1)[0] ?? "";
    const update = {
      update_id: this.updateId++,
      message: {
        message_id: messageId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: -1001, type: "supergroup", title: "Local Temple" },
        from: { id: 42, is_bot: false, first_name: "Local Admin" },
        text,
        ...(replyTo ? { reply_to_message: {
          message_id: replyTo,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -1001, type: "supergroup", title: "Local Temple" },
          text: "Bot prompt",
        } } : {}),
        ...(command.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: command.length }] } : {}),
      },
    } as unknown as Update;
    await this.bot.handleUpdate(update);
    return this.actions.slice(before);
  }

  async pressButton(data: string): Promise<TelegramAction[]> {
    const before = this.actions.length;
    const update: Update = {
      update_id: this.updateId++,
      callback_query: {
        id: `callback-${this.updateId}`,
        chat_instance: "local",
        from: { id: 42, is_bot: false, first_name: "Local Admin" },
        data,
        message: {
          message_id: this.latestBotMessageId() ?? 1,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -1001, type: "supergroup", title: "Local Temple" },
          text: "Local bot message",
        },
      },
    };
    await this.bot.handleUpdate(update);
    return this.actions.slice(before);
  }

  async sendPhoto(): Promise<TelegramAction[]> {
    const before = this.actions.length;
    const replyTo = this.latestBotMessageId();
    const update = {
      update_id: this.updateId++,
      message: {
        message_id: this.userMessageId++, date: Math.floor(Date.now() / 1000),
        chat: { id: -1001, type: "supergroup", title: "Local Temple" },
        from: { id: 42, is_bot: false, first_name: "Local Admin" },
        photo: [{ file_id: "local-photo", file_unique_id: "local-photo", width: 100, height: 100 }],
        ...(replyTo ? { reply_to_message: {
          message_id: replyTo, date: Math.floor(Date.now() / 1000),
          chat: { id: -1001, type: "supergroup", title: "Local Temple" }, text: "Bot prompt",
        } } : {}),
      },
    } as unknown as Update;
    await this.bot.handleUpdate(update);
    return this.actions.slice(before);
  }

  async sendPrivateStart(payload = ""): Promise<TelegramAction[]> {
    const before = this.actions.length;
    const text = payload ? `/start ${payload}` : "/start";
    const update = {
      update_id: this.updateId++,
      message: {
        message_id: this.userMessageId++, date: Math.floor(Date.now() / 1000),
        chat: { id: 84, type: "private", first_name: "Devotee" },
        from: { id: 84, is_bot: false, first_name: "Devotee" }, text,
        entities: [{ type: "bot_command", offset: 0, length: 6 }],
      },
    } as unknown as Update;
    await this.bot.handleUpdate(update);
    return this.actions.slice(before);
  }

  async sendSupergroupUpgrade(newChatId = -1002002): Promise<TelegramAction[]> {
    const before = this.actions.length;
    const update = {
      update_id: this.updateId++,
      message: {
        message_id: this.userMessageId++, date: Math.floor(Date.now() / 1000),
        chat: { id: -1001, type: "group", title: "Local Temple" },
        from: { id: 42, is_bot: false, first_name: "Local Admin" }, migrate_to_chat_id: newChatId,
      },
    } as unknown as Update;
    await this.bot.handleUpdate(update);
    return this.actions.slice(before);
  }

  private dependencies(): AppDependencies {
    const groupFields = new GroupFieldResolver(this.config.defaults.receiptFields);
    const temples = {
      findByGroupChatId: async () => this.temple,
      findById: async (id: string) => this.temple?.id === id ? this.temple : undefined,
      create: async (temple: Temple) => { this.temple = structuredClone(temple); },
      update: async (temple: Temple) => { this.temple = structuredClone(temple); },
      list: async () => this.temple ? [this.temple] : [],
    };
    const drafts = {
      create: async (draft: ReceiptDraft) => { this.drafts.set(draft.id, structuredClone(draft)); },
      find: async (id: string) => structuredClone(this.drafts.get(id)),
      update: async (draft: ReceiptDraft) => { this.drafts.set(draft.id, structuredClone(draft)); },
      claim: async (id: string) => { const draft = this.drafts.get(id); return draft ? structuredClone(draft) : undefined; },
      release: async () => undefined,
      delete: async (id: string) => { this.drafts.delete(id); },
      deleteActiveForUser: async () => undefined,
    };
    let id = 0;
    const receiptDrafts = {
      start: async (temple: Temple, userId: string, userName: string, values: Partial<Record<string, ReceiptFieldValue>> = {}) => {
        const now = new Date();
        const draft: ReceiptDraft = {
          id: `draft-${++id}`, receiptCode: `receipt-${id}`, templeId: temple.id, groupChatId: temple.groupChatId,
          createdByUserId: userId, createdByName: userName, schema: groupFields.schema(temple),
          data: { values: values as Record<string, ReceiptFieldValue> }, status: "pending", createdAt: now, updatedAt: now,
        };
        await drafts.create(draft);
        return draft;
      },
      get: drafts.find,
      setValue: async (draftId: string, key: string, value: ReceiptFieldValue) => {
        const draft = await drafts.find(draftId);
        if (!draft) return undefined;
        draft.data.values[key] = value;
        await drafts.update(draft);
        return draft;
      },
      trackInteractiveMessage: async (draftId: string, messageId: number) => {
        const draft = await drafts.find(draftId);
        if (!draft) return;
        draft.interactiveMessageIds = [...(draft.interactiveMessageIds ?? []), messageId];
        await drafts.update(draft);
      },
      togglePaymentMode: async (draftId: string) => drafts.find(draftId),
      discard: drafts.delete,
    };
    const emptyTotals = { totalCash: 0, totalUpi: 0, incomeTotal: 0, expenseTotal: 0, grandTotal: 0 };
    return {
      config: this.config,
      temples,
      drafts,
      receipts: {
        createIfAbsent: async (receipt: Receipt) => { this.receipts.set(`${receipt.templeId}:${receipt.code}`, receipt); },
        find: async (templeId: string, code: string) => this.receipts.get(`${templeId}:${code}`),
        markFirstViewed: async () => true,
        totals: async () => emptyTotals,
      },
      conversations: {
        read: async (key: string) => this.conversations.get(key),
        write: async (key: string, state: unknown) => { this.conversations.set(key, state); },
        delete: async (key: string) => { this.conversations.delete(key); },
      },
      receiptReader: { read: async () => ({ amount: 200 }) },
      telegramFiles: { download: async () => Buffer.from("local-receipt-image") },
      qr: { create: async () => Buffer.from("local-qr") },
      commandMenu: { syncGroup: async () => undefined, clearMemberOverride: async () => undefined },
      supergroupUpgrade: { updateChatId: async (oldId: string, newId: string) => {
        this.upgradedChat = { oldId, newId };
        if (this.temple?.groupChatId === oldId) this.temple.groupChatId = newId;
      } },
      groupFields,
      googleTokens: {
        get: async () => this.connected ? "local-token" : undefined,
        put: async () => { this.connected = true; },
        delete: async () => { this.connected = false; },
      },
      googleAccess: { verify: async () => {
        if (!this.connected || !this.temple?.sheetId) throw new Error("Google Sheet unavailable");
      } },
      googleConnection: {
        authorizationUrl: () => "https://example.test/google-authorize",
        complete: async () => this.temple!,
        disconnect: async () => { this.connected = false; },
      } as never,
      registration: {
        findByGroup: async () => this.temple,
        register: async (groupChatId: string, _userId: string, name: string, ownerEmail: string) => {
          this.temple = {
            id: "local-temple", groupChatId, name, ownerEmail, sheetId: "",
            schema: cloneSchema(this.config.defaults.receiptFields), createdAt: new Date(),
          };
          return this.temple;
        },
      } as never,
      receiptDrafts: receiptDrafts as never,
      receiptConfirmation: { confirm: async (draftId: string, temple: Temple) => {
        const draft = (await drafts.find(draftId))!;
        const receipt: Receipt = {
          code: draft.receiptCode, templeId: temple.id, groupChatId: temple.groupChatId, sheetId: temple.sheetId,
          schema: draft.schema, data: draft.data, createdByUserId: draft.createdByUserId, createdAt: new Date(),
        };
        this.receipts.set(`${temple.id}:${receipt.code}`, receipt);
        await drafts.delete(draftId);
        return receipt;
      } } as never,
      receiptDelivery: { deliver: async (templeId: string, code: string) => {
        const receipt = this.receipts.get(`${templeId}:${code}`);
        return receipt && this.temple ? { receipt, temple: this.temple } : undefined;
      } } as never,
      statusReport: { build: async () => ({ selected: { date: "2026-10-04", totals: emptyTotals }, days: [], periodTotal: emptyTotals, allTimeTotal: emptyTotals }) } as never,
      ledgerQuery: { answer: async (_temple: Temple, question: string) => `Local answer: ${question}` } as never,
      fieldSettings: new FieldSettings(
        temples,
        { synchronizeSchema: async () => undefined } as never,
        groupFields,
      ),
    };
  }

  private fakeApiResult(method: string, payload: Record<string, unknown>): unknown {
    if (method === "getChatAdministrators") return [{ status: "creator", user: { id: 42, is_bot: false, first_name: "Local Admin" }, is_anonymous: false }];
    if (method === "getChatMember") return { status: "creator", user: { id: 42, is_bot: false, first_name: "Local Admin" }, is_anonymous: false };
    if (method === "getFile") return { file_id: "local-photo", file_unique_id: "local-photo", file_size: 10, file_path: "local-photo.jpg" };
    if (method === "sendMessage" || method === "editMessageText") {
      const fingerprint = `${method}:${String(payload.chat_id)}:${String(payload.text)}`;
      const messageId = this.stableMessageIds.get(fingerprint) ?? ++this.botMessageId;
      this.stableMessageIds.set(fingerprint, messageId);
      payload.__messageId = messageId;
      return { message_id: messageId, date: Math.floor(Date.now() / 1000), chat: { id: Number(payload.chat_id ?? -1001), type: "supergroup", title: "Local Temple" }, text: String(payload.text ?? "") };
    }
    if (method === "sendPhoto") return { message_id: ++this.botMessageId, date: Math.floor(Date.now() / 1000), chat: { id: -1001, type: "supergroup", title: "Local Temple" }, photo: [] };
    return true;
  }
}
