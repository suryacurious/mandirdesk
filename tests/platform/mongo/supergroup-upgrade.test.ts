import assert from "node:assert/strict";
import test from "node:test";
import { MongoSupergroupUpgradeStore } from "../../../src/platform/mongo/stores";
import type { AppConfig } from "../../../src/types/config";

test("supergroup upgrade moves every chat-bound record and conversation key", async () => {
  const operations: Array<{ collection: string; operation: string; filter: unknown; update?: unknown }> = [];
  const names = {
    temples: "temples",
    drafts: "drafts",
    receipts: "receipts",
    views: "views",
    registrations: "registrations",
    conversations: "conversations",
    googleTokens: "googleTokens",
  } satisfies AppConfig["mongo"]["collections"];
  const collections = new Map<string, object>();
  const collection = (name: string) => {
    if (!collections.has(name)) collections.set(name, {
      updateMany: async (filter: unknown, update: unknown) => { operations.push({ collection: name, operation: "updateMany", filter, update }); },
      find: () => ({ toArray: async () => name === names.conversations
        ? [{ _id: "-123:42", state: { active: "details" }, updatedAt: new Date("2026-10-04T00:00:00Z") }]
        : [] }),
      updateOne: async (filter: unknown, update: unknown) => { operations.push({ collection: name, operation: "updateOne", filter, update }); },
      deleteOne: async (filter: unknown) => { operations.push({ collection: name, operation: "deleteOne", filter }); },
    });
    return collections.get(name);
  };
  const database = { db: async () => ({ collection }) };

  await new MongoSupergroupUpgradeStore(database as never, names).updateChatId("-123", "-100456");

  assert.deepEqual(
    operations.filter((item) => item.operation === "updateMany").map((item) => item.collection),
    [names.temples, names.drafts, names.receipts, names.registrations],
  );
  assert.ok(operations.some((item) => item.collection === names.conversations
    && item.operation === "updateOne"
    && JSON.stringify(item.filter) === JSON.stringify({ _id: "-100456:42" })));
  assert.ok(operations.some((item) => item.collection === names.conversations
    && item.operation === "deleteOne"
    && JSON.stringify(item.filter) === JSON.stringify({ _id: "-123:42" })));
});
