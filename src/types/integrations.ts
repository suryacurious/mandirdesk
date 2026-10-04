import type { LedgerSnapshot, Receipt, ReceiptFieldDefinition, ReceiptFieldValue, Temple } from "./receipt";

export interface Ledger {
  createTempleLedger(temple: Temple, fields: ReceiptFieldDefinition[]): Promise<{ sheetId: string; driveFolderId: string }>;
  findLedgerFolderId(temple: Temple): Promise<string>;
  appendReceiptIfAbsent(temple: Temple, receipt: Receipt): Promise<void>;
  markDelivered(temple: Temple, receiptCode: string): Promise<void>;
  synchronizeSchema(temple: Temple): Promise<void>;
  snapshot(temple: Temple): Promise<LedgerSnapshot>;
}

export interface GoogleLedgerAccess {
  verify(temple: Temple): Promise<void>;
}

export type GroupMenuState = "unregistered" | "locked" | "connected";
export interface CommandMenu {
  syncGroup(groupChatId: string, state: GroupMenuState): Promise<void>;
  clearMemberOverride(groupChatId: string, userId: string): Promise<void>;
}

export interface GoogleTokenVault {
  get(templeId: string): Promise<string | undefined>;
  put(templeId: string, refreshToken: string): Promise<void>;
  delete(templeId: string): Promise<void>;
}

export class GoogleAuthorizationRequiredError extends Error {
  constructor(cause?: unknown) {
    super("Google authorization is required", cause === undefined ? undefined : { cause });
    this.name = "GoogleAuthorizationRequiredError";
  }
}

export class GoogleSheetNotFoundError extends Error {
  constructor(cause?: unknown) {
    super("The configured Google Sheet was not found", cause === undefined ? undefined : { cause });
    this.name = "GoogleSheetNotFoundError";
  }
}

export interface GoogleAuthorizationResult {
  templeId: string;
  groupChatId: string;
  email?: string;
  refreshToken?: string;
}

export interface GoogleAuthorization {
  authorizationUrl(temple: Pick<Temple, "id" | "groupChatId" | "ownerEmail">, userId: string): string;
  exchange(code: string, signedState: string): Promise<GoogleAuthorizationResult>;
  revoke(refreshToken: string): Promise<void>;
}

export interface LedgerAnswerer { answer(question: string, snapshot: LedgerSnapshot): Promise<string> }
export interface ReceiptReader { read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>> }
export interface QrGenerator { create(payload: string): Promise<Buffer> }
export interface Identifier { short(): string }

/** Application time source shared by feature operations and platform clocks. */
export abstract class Clock {
  constructor(readonly timezone: string) {}

  abstract now(): Date;

  dateKey(date: Date = this.now()): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.timezone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? "";
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  dayRange(dateKey: string): { from: Date; to: Date } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error("Invalid date");
    const probe = new Date(`${dateKey}T12:00:00.000Z`);
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== dateKey) throw new Error("Invalid date");
    const zoneName = new Intl.DateTimeFormat("en-US", {
      timeZone: this.timezone, timeZoneName: "longOffset",
    }).formatToParts(probe).find((part) => part.type === "timeZoneName")?.value ?? "GMT+00:00";
    const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(zoneName);
    if (!match) throw new Error(`Unsupported timezone offset: ${zoneName}`);
    const direction = match[1] === "+" ? 1 : -1;
    const offsetMinutes = direction * (Number(match[2]) * 60 + Number(match[3]));
    const [year, month, day] = dateKey.split("-").map(Number);
    const from = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1) - offsetMinutes * 60_000);
    return { from, to: new Date(from.getTime() + 86_400_000) };
  }

  todayRange(): { from: Date; to: Date } { return this.dayRange(this.dateKey()); }

  recentDateKeys(count: number): string[] {
    const { from } = this.todayRange();
    return Array.from({ length: count }, (_, index) =>
      this.dateKey(new Date(from.getTime() - (count - index - 1) * 86_400_000)),
    );
  }
}

export interface TelegramFileDownloader {
  download(filePath: string): Promise<Buffer | undefined>;
}
