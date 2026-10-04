import { attachDatabasePool } from "@vercel/functions";
import { MongoClient, type Collection, type Db } from "mongodb";
import { readConfig } from "../../config";
import type { AppConfig } from "../../types/config";
import type { DashboardTotals, Receipt, ReceiptDraft, ReceiptView, RegistrationReservation, Temple } from "../../types/receipt";
import type {
  ConversationStateRepository, DraftRepository, ReceiptRepository,
  ReceiptViewRepository, RegistrationRepository, TempleRepository, SupergroupUpgradeStore,
} from "../../types/storage";

interface ConversationDocument { _id: string; state: unknown; updatedAt: Date }
type MongoConnectionConfig = Pick<AppConfig["mongo"], "uri" | "databaseName">;
type MongoCollectionNames = AppConfig["mongo"]["collections"];

export class MongoDatabase {
  private static singleton: MongoDatabase | undefined;
  private client: MongoClient | undefined;
  private connection: Promise<Db> | undefined;

  private constructor(private readonly config: MongoConnectionConfig) {}

  static shared(): MongoDatabase {
    if (!MongoDatabase.singleton) {
      const { uri, databaseName } = readConfig().mongo;
      MongoDatabase.singleton = new MongoDatabase({ uri, databaseName });
    }
    return MongoDatabase.singleton;
  }

  async db(): Promise<Db> {
    if (!this.connection) {
      const client = new MongoClient(this.config.uri, { maxPoolSize: 10, minPoolSize: 0 });
      this.client = client;
      attachDatabasePool(client);
      this.connection = client.connect()
        .then(() => client.db(this.config.databaseName))
        .catch((error: unknown) => {
          this.client = undefined;
          this.connection = undefined;
          throw error;
        });
    }
    return this.connection;
  }

  async ping(): Promise<void> { await (await this.db()).command({ ping: 1 }); }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = undefined;
    this.connection = undefined;
  }

  async ensureIndexes(names: MongoCollectionNames): Promise<void> {
    const db = await this.db();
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
    const [totals] = await (await this.collection()).aggregate<DashboardTotals>([
      { $match: { templeId, createdAt: { $gte: from, $lt: to } } },
      { $group: {
        _id: null,
        totalCash: { $sum: { $cond: [{ $eq: ["$data.values.paymentMode", "Cash"] }, "$data.values.amount", 0] } },
        totalUpi: { $sum: { $cond: [{ $eq: ["$data.values.paymentMode", "UPI"] }, "$data.values.amount", 0] } },
        incomeTotal: { $sum: { $cond: [{ $gt: ["$data.values.amount", 0] }, "$data.values.amount", 0] } },
        expenseTotal: { $sum: { $cond: [{ $lt: ["$data.values.amount", 0] }, "$data.values.amount", 0] } },
        grandTotal: { $sum: "$data.values.amount" },
      } },
      { $project: { _id: 0, totalCash: 1, totalUpi: 1, incomeTotal: 1, expenseTotal: 1, grandTotal: 1 } },
    ]).toArray();
    return totals ?? { totalCash: 0, totalUpi: 0, incomeTotal: 0, expenseTotal: 0, grandTotal: 0 };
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

/** Moves all Mongo records from Telegram's old basic-group chat ID to its new supergroup chat ID. */
export class MongoSupergroupUpgradeStore implements SupergroupUpgradeStore {
  constructor(private readonly database: MongoDatabase, private readonly names: AppConfig["mongo"]["collections"]) {}

  async updateChatId(oldGroupChatId: string, newGroupChatId: string): Promise<void> {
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
