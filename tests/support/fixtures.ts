import { readConfig } from "../../src/config";
import { cloneSchema } from "../../src/types/receipt-fields";
import type { Temple } from "../../src/types/receipt";
import { FixedClock } from "./fakes";

export const testConfig = readConfig();

export function fixedClock(): FixedClock {
  return new FixedClock("Asia/Kolkata", new Date("2026-09-20T04:30:00.000Z"));
}

export function templeFixture(): Temple {
  return {
    id: "temple01",
    groupChatId: "-1001",
    name: "Sri Temple",
    sheetId: "sheet-1",
    ownerEmail: "owner@example.com",
    schema: cloneSchema(testConfig.defaults.receiptFields),
    createdAt: new Date("2026-09-20T04:30:00.000Z"),
  };
}
