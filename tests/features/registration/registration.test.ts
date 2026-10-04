import assert from "node:assert/strict";
import test from "node:test";
import { Registration } from "../../../src/features/registration/registration";
import { FakeLedger, MemoryRegistrationRepository, MemoryTempleRepository, SequenceIdentifier } from "../../support/fakes";
import { fixedClock, templeFixture, testConfig } from "../../support/fixtures";

test("registration reservation prevents concurrent duplicate registration", async () => {
  const temples = new MemoryTempleRepository();
  const registrations = new MemoryRegistrationRepository();
  const service = new Registration(testConfig, temples, registrations, new FakeLedger(), new SequenceIdentifier(), fixedClock());
  const results = await Promise.allSettled([
    service.register("-1001", "1", "Temple", "one@example.com"),
    service.register("-1001", "2", "Temple", "two@example.com"),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal((await temples.list()).length, 1);
});

test("Google reconnection reuses an existing ledger instead of creating another Sheet", async () => {
  const temples = new MemoryTempleRepository();
  const registrations = new MemoryRegistrationRepository();
  const ledger = new FakeLedger();
  const service = new Registration(testConfig, temples, registrations, ledger, new SequenceIdentifier(), fixedClock());
  const existing = templeFixture();
  existing.driveFolderId = "folder-existing";
  await temples.create(existing);

  const completed = await service.completeGoogleSetup(existing);
  assert.equal(ledger.createCount, 0);
  assert.equal(completed.sheetId, "sheet-1");
  assert.equal(completed.driveFolderId, "folder-existing");
});
