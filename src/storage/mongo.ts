import { randomBytes } from "node:crypto";
import { attachDatabasePool } from "@vercel/functions";
import { MongoClient, type Collection, type Db } from "mongodb";
import type { AppConfig } from "../types/config.js";
import type { DashboardTotals, Receipt, ReceiptDraft, ReceiptView, RegistrationReservation, Temple } from "../types/receipt.js";
import type {
  ConversationStateRepository, DraftRepository, Identifier, ReceiptRepository,
  ReceiptViewRepository, RegistrationRepository, TempleRepository, GroupMigration,
} from "../services/contracts.js";

interface ConversationDocument { _id: string; state: unknown; updatedAt: Date }

export class MongoDatabase {
  private client: MongoClient | undefined;
  private database: Db | undefined;

  constructor(private readonly config: AppConfig["mongo"]) {}

  async db(): Promise<Db> {
    if (!this.client) {
      this.client = new MongoClient(this.config.uri, { maxPoolSize: 10, minPoolSize: 0 });
      attachDatabasePool(this.client);
      await this.client.connect();
      this.database = this.client.db(this.config.databaseName);
    }
    return this.database as Db;
  }

  async ping(): Promise<void> { await (await this.db()).command({ ping: 1 }); }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = undefined;
    this.database = undefined;
  }

  async ensureIndexes(): Promise<void> {
    const db = await this.db();
    const names = this.config.collections;
    await Promise.all([
      db.collection(names.temples).createIndexes([
        { key: { id: 1 }, unique: true }, { key: { groupChatId: 1 }, unique: true },
      ]),
      db.collection(names.drafts).createIndexes([
        { key: { id: 1 }, unique: true }, { key: { groupChatId: 1, createdByUserId: 1, status: 1 } },
      ]),
      db.collection(names.receipts).createIndex({ templeId: 1, code: 1 }, { unique: true }),
      db.collection(names.views).createIndex({ templeId: 1, receiptCode: 1, viewedAt: 1 }),
      db.collection(names.registrations).createIndex({ groupChatId: 1 }, { unique: true }),
      db.collection(names.googleTokens).createIndex({ updatedAt: 1 }),
    ]);
  }
}

export class MongoTempleRepository implements TempleRepository {
  constructor(private readonly database: MongoDatabase, private readonly name: string) {}
  private async collection(): Promise<Collection<Temple>> { return (await this.database.db()).collection<Temple>(this.name); }
  async findByGroupChatId(groupChatId: string): Promise<Temple | undefined> { return (await (await this.collection()).findOne({ groupChatId })) ?? undefined; }
  async findById(id: string): Promise<Temple | undefined> { return (await (await this.collection()).findOne({ id })) ?? undefined; }
  async create(temple: Temple): Promise<void> { await (await this.collection()).insertOne(temple); }
  async update(temple: Temple): Promise<void> { await (await this.collection()).replaceOne({ id: temple.id }, temple); }
  async list(): Promise<Temple[]> { return (await this.collection()).find().toArray(); }
}

export class MongoRegistrationRepository implements RegistrationRepository {
  constructor(private readonly database: MongoDatabase, private readonly name: string) {}
  private async collection(): Promise<Collection<RegistrationReservation>> { return (await this.database.db()).collection<RegistrationReservation>(this.name); }
  async acquire(groupChatId: string, userId: string): Promise<boolean> {
    const collection = await this.collection();
    const failed = await collection.findOneAndUpdate(
      { groupChatId, state: "failed" },
      { $set: { userId, state: "running", updatedAt: new Date() }, $unset: { error: "" } },
      { returnDocument: "after" },
    );
    if (failed) return true;
    try {
      await collection.insertOne({ groupChatId, userId, state: "running", updatedAt: new Date() });
      return true;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === 11000) return false;
      throw error;
    }
  }
  async fail(groupChatId: string, message: string): Promise<void> { await (await this.collection()).updateOne({ groupChatId }, { $set: { state: "failed", error: message, updatedAt: new Date() } }); }
  async release(groupChatId: string): Promise<void> { await (await this.collection()).deleteOne({ groupChatId }); }
  async find(groupChatId: string): Promise<RegistrationReservation | undefined> { return (await (await this.collection()).findOne({ groupChatId })) ?? undefined; }
}

export class MongoDraftRepository implements DraftRepository {
  constructor(private readonly database: MongoDatabase, private readonly name: string) {}
  private async collection(): Promise<Collection<ReceiptDraft>> { return (await this.database.db()).collection<ReceiptDraft>(this.name); }
  async create(draft: ReceiptDraft): Promise<void> { await (await this.collection()).insertOne(draft); }
  async find(id: string): Promise<ReceiptDraft | undefined> { return (await (await this.collection()).findOne({ id })) ?? undefined; }
  async update(draft: ReceiptDraft): Promise<void> { await (await this.collection()).replaceOne({ id: draft.id }, draft); }
  async claim(id: string): Promise<ReceiptDraft | undefined> {
    return (await (await this.collection()).findOneAndUpdate(
      { id, status: "pending" }, { $set: { status: "confirming", updatedAt: new Date() } }, { returnDocument: "after" },
    )) ?? undefined;
  }
  async release(id: string): Promise<void> { await (await this.collection()).updateOne({ id, status: "confirming" }, { $set: { status: "pending", updatedAt: new Date() } }); }
  async delete(id: string): Promise<void> { await (await this.collection()).deleteOne({ id }); }
  async deleteActiveForUser(groupChatId: string, userId: string): Promise<void> { await (await this.collection()).deleteMany({ groupChatId, createdByUserId: userId }); }
}

export class MongoReceiptRepository implements ReceiptRepository {
  constructor(private readonly database: MongoDatabase, private readonly name: string) {}
  private async collection(): Promise<Collection<Receipt>> { return (await this.database.db()).collection<Receipt>(this.name); }
  async createIfAbsent(receipt: Receipt): Promise<void> { await (await this.collection()).updateOne({ templeId: receipt.templeId, code: receipt.code }, { $setOnInsert: receipt }, { upsert: true }); }
  async find(templeId: string, code: string): Promise<Receipt | undefined> { return (await (await this.collection()).findOne({ templeId, code })) ?? undefined; }
  async markFirstViewed(templeId: string, code: string, viewedAt: Date): Promise<boolean> {
    const result = await (await this.collection()).updateOne(
      { templeId, code, firstViewedAt: { $exists: false } },
      { $set: { firstViewedAt: viewedAt } },
    );
    return result.modifiedCount === 1;
  }
  async totals(templeId: string, from: Date, to: Date): Promise<DashboardTotals> {
    const rows = await (await this.collection()).aggregate<{ _id: string; total: number }>([
      { $match: { templeId, createdAt: { $gte: from, $lt: to } } },
      { $group: { _id: "$data.values.paymentMode", total: { $sum: "$data.values.amount" } } },
    ]).toArray();
    const cash = rows.find((row) => row._id === "Cash")?.total ?? 0;
    const upi = rows.find((row) => row._id === "UPI")?.total ?? 0;
    return { totalCash: cash, totalUpi: upi, grandTotal: cash + upi };
  }
}

export class MongoReceiptViewRepository implements ReceiptViewRepository {
  constructor(private readonly database: MongoDatabase, private readonly name: string) {}
  async record(view: ReceiptView): Promise<void> { await (await this.database.db()).collection<ReceiptView>(this.name).insertOne(view); }
}

export class MongoConversationStateRepository implements ConversationStateRepository {
  constructor(private readonly database: MongoDatabase, private readonly name: string) {}
  private async collection(): Promise<Collection<ConversationDocument>> { return (await this.database.db()).collection<ConversationDocument>(this.name); }
  async read(key: string): Promise<unknown | undefined> { return (await (await this.collection()).findOne({ _id: key }))?.state; }
  async write(key: string, state: unknown): Promise<void> { await (await this.collection()).updateOne({ _id: key }, { $set: { state, updatedAt: new Date() } }, { upsert: true }); }
  async delete(key: string): Promise<void> { await (await this.collection()).deleteOne({ _id: key }); }
}

export class MongoGroupMigration implements GroupMigration {
  constructor(private readonly database: MongoDatabase, private readonly names: AppConfig["mongo"]["collections"]) {}

  async move(oldGroupChatId: string, newGroupChatId: string): Promise<void> {
    if (oldGroupChatId === newGroupChatId) return;
    const db = await this.database.db();
    await db.collection(this.names.temples).updateMany({ groupChatId: oldGroupChatId }, { $set: { groupChatId: newGroupChatId } });
    await Promise.all([
      db.collection(this.names.drafts).updateMany({ groupChatId: oldGroupChatId }, { $set: { groupChatId: newGroupChatId } }),
      db.collection(this.names.receipts).updateMany({ groupChatId: oldGroupChatId }, { $set: { groupChatId: newGroupChatId } }),
      db.collection(this.names.registrations).updateMany({ groupChatId: oldGroupChatId }, { $set: { groupChatId: newGroupChatId } }),
    ]);
    const conversations = db.collection<ConversationDocument>(this.names.conversations);
    const documents = await conversations.find({ _id: { $regex: `^${oldGroupChatId}:` } }).toArray();
    for (const document of documents) {
      const newKey = `${newGroupChatId}:${document._id.slice(oldGroupChatId.length + 1)}`;
      await conversations.updateOne(
        { _id: newKey },
        { $set: { state: document.state, updatedAt: document.updatedAt } },
        { upsert: true },
      );
      await conversations.deleteOne({ _id: document._id });
    }
  }
}

export class RandomIdentifier implements Identifier { short(): string { return randomBytes(9).toString("base64url"); } }
