import assert from "node:assert/strict";
import test from "node:test";
import { LedgerQuery } from "../../../src/features/query/ledger-query";
import { FakeLedger } from "../../support/fakes";
import { templeFixture } from "../../support/fixtures";

test("ledger questions are trimmed before the answerer receives a fresh snapshot", async () => {
  let receivedQuestion = "";
  let receivedRows: unknown;
  const query = new LedgerQuery(new FakeLedger(), {
    answer: async (question, snapshot) => {
      receivedQuestion = question;
      receivedRows = snapshot.rows;
      return "₹100";
    },
  });

  assert.equal(await query.answer(templeFixture(), "  Total?  "), "₹100");
  assert.equal(receivedQuestion, "Total?");
  assert.deepEqual(receivedRows, [["Amount"], [100]]);
  await assert.rejects(query.answer(templeFixture(), "   "), /question is required/i);
});
