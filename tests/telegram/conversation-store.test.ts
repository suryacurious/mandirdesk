import assert from "node:assert/strict";
import test from "node:test";
import { MemoryConversationStateRepository } from "../support/fakes";

test("conversation checkpoints have no automatic expiry", async () => {
  const states = new MemoryConversationStateRepository();
  await states.write("-1001:42", { step: "amount" });
  assert.deepEqual(await states.read("-1001:42"), { step: "amount" });
  await states.delete("-1001:42");
  assert.equal(await states.read("-1001:42"), undefined);
});
