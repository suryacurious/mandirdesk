import { google } from "googleapis";
import type { AppConfig } from "../types/config.js";
import type { Ledger } from "../services/contracts.js";
import type { Receipt, ReceiptFieldDefinition, Temple } from "../types/receipt.js";

function columnName(index: number): string {
  let result = "";
  for (let current = index + 1; current > 0; current = Math.floor((current - 1) / 26)) {
    result = String.fromCharCode(65 + ((current - 1) % 26)) + result;
  }
  return result;
}

export class GoogleLedger implements Ledger {
  private readonly auth;
  private readonly sheets;
  private readonly drive;

  constructor(private readonly config: AppConfig["google"], private readonly timezone: string) {
    this.auth = new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
    this.auth.setCredentials({ refresh_token: config.refreshToken });
    this.sheets = google.sheets({ version: "v4", auth: this.auth });
    this.drive = google.drive({ version: "v3", auth: this.auth });
  }

  async createTempleLedger(templeName: string, ownerEmail: string, fields: ReceiptFieldDefinition[]): Promise<string> {
    const response = await this.drive.files.create({
      requestBody: {
        name: `${templeName} — MandirDesk Ledger`,
        mimeType: "application/vnd.google-apps.spreadsheet",
        parents: [this.config.driveFolderId],
      },
      fields: "id",
    });
    const sheetId = response.data.id;
    if (!sheetId) throw new Error("Google did not return a spreadsheet ID");
    await this.configureSpreadsheet(sheetId);
    await this.initialize(sheetId, fields);
    await this.drive.permissions.create({
      fileId: sheetId,
      sendNotificationEmail: true,
      requestBody: { type: "user", role: "writer", emailAddress: ownerEmail },
    });
    return sheetId;
  }

  private async configureSpreadsheet(sheetId: string): Promise<void> {
    await this.sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: [
          {
            updateSpreadsheetProperties: {
              properties: { timeZone: this.timezone },
              fields: "timeZone",
            },
          },
          {
            updateSheetProperties: {
              properties: {
                sheetId: 0,
                title: this.config.tabs.receipts,
                index: 0,
                gridProperties: { frozenRowCount: 1 },
              },
              fields: "title,index,gridProperties.frozenRowCount",
            },
          },
          { addSheet: { properties: { title: this.config.tabs.dashboard, index: 1 } } },
        ],
      },
    });
  }

  private async initialize(sheetId: string, fields: ReceiptFieldDefinition[]): Promise<void> {
    const headers = this.headers(fields);
    const amount = fields.find((field) => field.key === "amount");
    const mode = fields.find((field) => field.key === "paymentMode");
    if (!amount || !mode) throw new Error("Receipt schema requires amount and payment mode");
    const amountColumn = columnName(amount.sheetColumn);
    const modeColumn = columnName(mode.sheetColumn);
    const receipts = this.config.tabs.receipts;
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        valueInputOption: "USER_ENTERED",
        data: [
          { range: `'${receipts}'!A1:${columnName(headers.length - 1)}1`, values: [headers] },
          { range: `'${this.config.tabs.dashboard}'!A1:B4`, values: [
            ["Metric", "Today (INR)"],
            ["Cash", `=SUMIFS('${receipts}'!${amountColumn}:${amountColumn},'${receipts}'!${modeColumn}:${modeColumn},"Cash",'${receipts}'!B:B,">="&TODAY(),'${receipts}'!B:B,"<"&TODAY()+1)`],
            ["UPI", `=SUMIFS('${receipts}'!${amountColumn}:${amountColumn},'${receipts}'!${modeColumn}:${modeColumn},"UPI",'${receipts}'!B:B,">="&TODAY(),'${receipts}'!B:B,"<"&TODAY()+1)`],
            ["Grand Total", "=SUM(B2:B3)"],
          ] },
        ],
      },
    });
    await this.sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: [{
          repeatCell: {
            range: { sheetId: 0, startRowIndex: 1, startColumnIndex: 1, endColumnIndex: 2 },
            cell: { userEnteredFormat: { numberFormat: { type: "DATE_TIME", pattern: "dd/mm/yyyy hh:mm:ss" } } },
            fields: "userEnteredFormat.numberFormat",
          },
        }],
      },
    });
  }

  private headers(fields: ReceiptFieldDefinition[]): string[] {
    const size = Math.max(3, this.config.metadataColumns.addedBy + 1, ...fields.map((field) => field.sheetColumn + 1));
    const headers = Array.from<string>({ length: size }).fill("");
    headers[0] = this.config.metadataHeaders.code;
    headers[1] = this.config.metadataHeaders.loggedAt;
    headers[2] = this.config.metadataHeaders.delivered;
    headers[this.config.metadataColumns.addedBy] = this.config.metadataHeaders.addedBy;
    for (const field of fields) headers[field.sheetColumn] = field.active ? field.label : `${field.label} (Inactive)`;
    return headers;
  }

  async synchronizeSchema(temple: Temple): Promise<void> {
    const headers = this.headers(temple.schema.fields);
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: temple.sheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: [
          { range: `'${this.config.tabs.receipts}'!A1:${columnName(headers.length - 1)}1`, values: [headers] },
          { range: `'${this.config.tabs.dashboard}'!B1`, values: [["Today (INR)"]] },
        ],
      },
    });
  }

  async appendReceiptIfAbsent(temple: Temple, receipt: Receipt): Promise<void> {
    // A receipt may contain fields added after the spreadsheet was created.
    // Re-applying the current schema is idempotent and guarantees those stable
    // columns exist before the row is appended.
    await this.synchronizeSchema(temple);
    const codes = await this.sheets.spreadsheets.values.get({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!A:A`,
    });
    if ((codes.data.values ?? []).some((row) => row[0] === receipt.code)) return;
    const width = Math.max(3, this.config.metadataColumns.addedBy + 1, ...receipt.schema.fields.map((field) => field.sheetColumn + 1));
    const row = Array.from<string | number>({ length: width }).fill("");
    row[0] = receipt.code;
    row[1] = receipt.createdAt.getTime() / 86_400_000 + 25_569 + 5.5 / 24;
    row[2] = "N";
    row[this.config.metadataColumns.addedBy] = receipt.createdByName ?? "";
    for (const field of receipt.schema.fields) row[field.sheetColumn] = receipt.data.values[field.key] ?? "";
    await this.sheets.spreadsheets.values.append({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!A:ZZ`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [row] },
    });
  }

  async markDelivered(temple: Temple, receiptCode: string): Promise<void> {
    const response = await this.sheets.spreadsheets.values.get({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!A:A`,
    });
    const rowIndex = (response.data.values ?? []).findIndex((row) => row[0] === receiptCode);
    if (rowIndex < 0) return;
    await this.sheets.spreadsheets.values.update({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!C${rowIndex + 1}`,
      valueInputOption: "RAW",
      requestBody: { values: [["Y"]] },
    });
  }
}
