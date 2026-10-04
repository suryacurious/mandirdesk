import { google } from "googleapis";
import type { AppConfig } from "../../types/config";
import { GoogleAuthorizationRequiredError, GoogleSheetNotFoundError, type GoogleLedgerAccess, type GoogleTokenVault, type Ledger } from "../../types/integrations";
import type { LedgerSnapshot, Receipt, ReceiptFieldDefinition, Temple } from "../../types/receipt";
import { createGoogleAuth, isGoogleAuthorizationFailure, isGoogleResourceNotFound } from "./authentication";

function columnName(index: number): string {
  let result = "";
  for (let current = index + 1; current > 0; current = Math.floor((current - 1) / 26)) {
    result = String.fromCharCode(65 + ((current - 1) % 26)) + result;
  }
  return result;
}

const COLUMN_METADATA_KEY = "mandirdeskColumn";
const CODE_KEY = "system:code";
const LOGGED_AT_KEY = "system:loggedAt";
const DELIVERED_KEY = "system:delivered";
const ADDED_BY_KEY = "system:addedBy";

interface ColumnBinding {
  key: string;
  header: string;
  preferredColumn: number;
}

type ColumnMap = Map<string, number>;

export class GoogleLedgerClient {
  private readonly authSession;
  private readonly sheets;
  private readonly drive;

  constructor(
    private readonly config: AppConfig["google"],
    private readonly timezone: string,
    refreshToken: string,
    onRotate: (refreshToken: string) => Promise<void>,
  ) {
    const auth = createGoogleAuth(config, refreshToken, onRotate);
    this.authSession = { ready: async () => undefined };
    this.sheets = google.sheets({ version: "v4", auth });
    this.drive = google.drive({ version: "v3", auth });
  }

  async createTempleLedger(templeName: string, fields: ReceiptFieldDefinition[]): Promise<{ sheetId: string; driveFolderId: string }> {
    await this.authSession.ready();
    const existingFolders = await this.drive.files.list({
      q: "mimeType='application/vnd.google-apps.folder' and name='MandirDesk' and trashed=false",
      spaces: "drive", fields: "files(id)", pageSize: 1,
    });
    let driveFolderId = existingFolders.data.files?.[0]?.id ?? undefined;
    if (!driveFolderId) {
      const folder = await this.drive.files.create({
        requestBody: { name: "MandirDesk", mimeType: "application/vnd.google-apps.folder" }, fields: "id",
      });
      driveFolderId = folder.data.id ?? undefined;
    }
    if (!driveFolderId) throw new Error("Google did not return a folder ID");
    const response = await this.drive.files.create({
      requestBody: {
        name: `${templeName} — MandirDesk Ledger`,
        mimeType: "application/vnd.google-apps.spreadsheet",
        parents: [driveFolderId],
      },
      fields: "id",
    });
    const sheetId = response.data.id;
    if (!sheetId) throw new Error("Google did not return a spreadsheet ID");
    await this.configureSpreadsheet(sheetId);
    await this.initialize(sheetId, fields);
    return { sheetId, driveFolderId };
  }

  async findLedgerFolderId(sheetId: string): Promise<string> {
    await this.authSession.ready();
    const response = await this.drive.files.get({ fileId: sheetId, fields: "parents" });
    const driveFolderId = response.data.parents?.[0];
    if (!driveFolderId) throw new Error("The configured Google Sheet is not stored inside a Drive folder");
    return driveFolderId;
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
    const initial = new Map(this.bindings(fields).map((binding) => [binding.key, binding.preferredColumn]));
    const amountColumn = columnName(initial.get("field:amount")!);
    const modeColumn = columnName(initial.get("field:paymentMode")!);
    const receipts = this.config.tabs.receipts;
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        valueInputOption: "USER_ENTERED",
        data: [
          { range: `'${receipts}'!A1:${columnName(headers.length - 1)}1`, values: [headers] },
          { range: `'${this.config.tabs.dashboard}'!A1:C4`, values: [
            ["Metric", "Today (INR)", "All Time (INR)"],
            ["Cash", `=SUMIFS('${receipts}'!${amountColumn}:${amountColumn},'${receipts}'!${modeColumn}:${modeColumn},"Cash",'${receipts}'!B:B,">="&TODAY(),'${receipts}'!B:B,"<"&TODAY()+1)`, `=SUMIF('${receipts}'!${modeColumn}:${modeColumn},"Cash",'${receipts}'!${amountColumn}:${amountColumn})`],
            ["UPI", `=SUMIFS('${receipts}'!${amountColumn}:${amountColumn},'${receipts}'!${modeColumn}:${modeColumn},"UPI",'${receipts}'!B:B,">="&TODAY(),'${receipts}'!B:B,"<"&TODAY()+1)`, `=SUMIF('${receipts}'!${modeColumn}:${modeColumn},"UPI",'${receipts}'!${amountColumn}:${amountColumn})`],
            ["Grand Total", "=SUM(B2:B3)", "=SUM(C2:C3)"],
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
    await this.ensureColumnBindings(sheetId, fields);
  }

  private headers(fields: ReceiptFieldDefinition[]): string[] {
    const bindings = this.bindings(fields);
    const size = Math.max(...bindings.map((binding) => binding.preferredColumn)) + 1;
    const headers = Array.from<string>({ length: size }).fill("");
    headers[0] = this.config.metadataHeaders.code;
    headers[1] = this.config.metadataHeaders.loggedAt;
    headers[2] = this.config.metadataHeaders.delivered;
    headers[this.config.metadataColumns.addedBy] = this.config.metadataHeaders.addedBy;
    for (const binding of bindings) headers[binding.preferredColumn] = binding.header;
    return headers;
  }

  private bindings(fields: ReceiptFieldDefinition[]): ColumnBinding[] {
    let nextFieldColumn = 3;
    const fieldBindings = fields.map((field) => {
      while (nextFieldColumn === this.config.metadataColumns.addedBy) nextFieldColumn += 1;
      return {
        key: `field:${field.key}`,
        header: field.active ? field.label : `${field.label} (Inactive)`,
        preferredColumn: nextFieldColumn++,
      };
    });
    return [
      { key: CODE_KEY, header: this.config.metadataHeaders.code, preferredColumn: 0 },
      { key: LOGGED_AT_KEY, header: this.config.metadataHeaders.loggedAt, preferredColumn: 1 },
      { key: DELIVERED_KEY, header: this.config.metadataHeaders.delivered, preferredColumn: 2 },
      { key: ADDED_BY_KEY, header: this.config.metadataHeaders.addedBy, preferredColumn: this.config.metadataColumns.addedBy },
      ...fieldBindings,
    ];
  }

  private async ensureColumnBindings(sheetId: string, fields: ReceiptFieldDefinition[]): Promise<ColumnMap> {
    const receipts = this.config.tabs.receipts;
    const [spreadsheet, headerResponse, metadataResponse] = await Promise.all([
      this.sheets.spreadsheets.get({
        spreadsheetId: sheetId,
        fields: "sheets(properties(sheetId,title,gridProperties(columnCount)))",
      }),
      this.sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `'${receipts}'!1:1` }),
      this.sheets.spreadsheets.developerMetadata.search({
        spreadsheetId: sheetId,
        requestBody: { dataFilters: [{ developerMetadataLookup: { metadataKey: COLUMN_METADATA_KEY } }] },
      }),
    ]);
    const sheet = spreadsheet.data.sheets?.find((candidate) => candidate.properties?.title === receipts);
    const receiptSheetId = sheet?.properties?.sheetId;
    if (receiptSheetId === undefined || receiptSheetId === null) throw new Error(`Google Sheet tab not found: ${receipts}`);
    const columnCount = sheet?.properties?.gridProperties?.columnCount ?? 0;
    let headers = (headerResponse.data.values?.[0] ?? []).map((value) => String(value));
    const columns: ColumnMap = new Map();
    const duplicateMetadataIds: number[] = [];
    const metadataIds = new Map<string, number>();

    for (const match of metadataResponse.data.matchedDeveloperMetadata ?? []) {
      const metadata = match.developerMetadata;
      const range = metadata?.location?.dimensionRange;
      if (metadata?.metadataKey !== COLUMN_METADATA_KEY || !metadata.metadataValue) continue;
      // Google omits a zero-valued sheetId from JSON responses. The Receipts
      // tab is normally sheet 0, so treating an omitted value as 0 prevents
      // every synchronization from creating another copy of the metadata.
      const metadataSheetId = range?.sheetId ?? 0;
      if (metadataSheetId !== receiptSheetId || range?.dimension !== "COLUMNS" || range.startIndex === undefined || range.startIndex === null) continue;
      const existingColumn = columns.get(metadata.metadataValue);
      if (existingColumn !== undefined && existingColumn !== range.startIndex) {
        throw new Error(`Conflicting MandirDesk column metadata: ${metadata.metadataValue}`);
      }
      if (existingColumn === range.startIndex) {
        if (metadata.metadataId !== undefined && metadata.metadataId !== null) duplicateMetadataIds.push(metadata.metadataId);
        continue;
      }
      columns.set(metadata.metadataValue, range.startIndex);
      if (metadata.metadataId !== undefined && metadata.metadataId !== null) metadataIds.set(metadata.metadataValue, metadata.metadataId);
    }

    // Older deployments misread sheetId 0 as missing and accumulated duplicate
    // metadata until Google rejected all further schema changes. Clean those
    // duplicates in bounded batches while retaining one stable binding per key.
    for (let offset = 0; offset < duplicateMetadataIds.length; offset += 500) {
      const requests = duplicateMetadataIds.slice(offset, offset + 500).map((metadataId) => ({
        deleteDeveloperMetadata: {
          dataFilter: { developerMetadataLookup: { metadataId } },
        },
      }));
      await this.sheets.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
    }

    const required = this.bindings(fields);
    const requiredKeys = new Set(required.map((binding) => binding.key));
    if (required.some((binding) => !columns.has(binding.key))) {
      const fullSheet = await this.sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: `'${receipts}'!A:ZZ`,
        valueRenderOption: "FORMATTED_VALUE",
      });
      headers = (fullSheet.data.values?.[0] ?? headers).map((value) => String(value));
    }
    const retirementRequests: object[] = [];
    for (const [key, metadataId] of metadataIds) {
      if (!key.startsWith("field:") || requiredKeys.has(key)) continue;
      const column = columns.get(key)!;
      retirementRequests.push({
        updateDeveloperMetadata: {
          dataFilters: [{ developerMetadataLookup: { metadataId } }],
          developerMetadata: { metadataValue: `retired:${key}` },
          fields: "metadataValue",
        },
      });
      columns.delete(key);
      columns.set(`retired:${key}`, column);
    }
    if (retirementRequests.length > 0) {
      await this.sheets.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests: retirementRequests } });
    }
    const occupied = new Set(columns.values());
    const legacySheet = columns.size === 0;
    const additions: Array<{ binding: ColumnBinding; column: number }> = [];
    let nextColumn = Math.max(headers.length - 1, ...occupied);

    for (const binding of required) {
      if (columns.has(binding.key)) continue;
      const acceptableHeaders = new Set([binding.header, binding.header.replace(/ \(Inactive\)$/, "")]);
      const headerMatches = headers
        .map((header, index) => acceptableHeaders.has(header) && !occupied.has(index) ? index : -1)
        .filter((index) => index >= 0);
      if (headerMatches.length > 1) throw new Error(`Duplicate Google Sheet header: ${binding.header}`);
      let column = headerMatches[0];
      if (column === undefined && !occupied.has(binding.preferredColumn)
        && (legacySheet || (headers[binding.preferredColumn] ?? "") === "")) {
        column = binding.preferredColumn;
      }
      if (column === undefined) {
        do { nextColumn += 1; } while (occupied.has(nextColumn));
        column = nextColumn;
      }
      occupied.add(column);
      columns.set(binding.key, column);
      additions.push({ binding, column });
    }

    if (additions.length > 0) {
      const highestColumn = Math.max(...additions.map(({ column }) => column));
      const requests: object[] = [];
      if (highestColumn >= columnCount) {
        requests.push({ appendDimension: { sheetId: receiptSheetId, dimension: "COLUMNS", length: highestColumn - columnCount + 1 } });
      }
      for (const { binding, column } of additions) {
        requests.push({
          createDeveloperMetadata: {
            developerMetadata: {
              metadataKey: COLUMN_METADATA_KEY,
              metadataValue: binding.key,
              location: {
                dimensionRange: {
                  sheetId: receiptSheetId,
                  dimension: "COLUMNS",
                  startIndex: column,
                  endIndex: column + 1,
                },
              },
              visibility: "DOCUMENT",
            },
          },
        });
      }
      await this.sheets.spreadsheets.batchUpdate({ spreadsheetId: sheetId, requestBody: { requests } });
    }
    return columns;
  }

  private async synchronizeSchemaAndGetColumns(temple: Temple): Promise<ColumnMap> {
    const columns = await this.ensureColumnBindings(temple.sheetId, temple.schema.fields);
    const data = this.bindings(temple.schema.fields).map((binding) => ({
      range: `'${this.config.tabs.receipts}'!${columnName(columns.get(binding.key)!)}1`,
      values: [[binding.header]],
    }));
    const amountColumn = columnName(columns.get("field:amount")!);
    const modeColumn = columnName(columns.get("field:paymentMode")!);
    const loggedAtColumn = columnName(columns.get(LOGGED_AT_KEY)!);
    const receipts = this.config.tabs.receipts;
    data.push({ range: `'${this.config.tabs.dashboard}'!A1:C4`, values: [
      ["Metric", "Today (INR)", "All Time (INR)"],
      ["Cash", `=SUMIFS('${receipts}'!${amountColumn}:${amountColumn},'${receipts}'!${modeColumn}:${modeColumn},"Cash",'${receipts}'!${loggedAtColumn}:${loggedAtColumn},">="&TODAY(),'${receipts}'!${loggedAtColumn}:${loggedAtColumn},"<"&TODAY()+1)`, `=SUMIF('${receipts}'!${modeColumn}:${modeColumn},"Cash",'${receipts}'!${amountColumn}:${amountColumn})`],
      ["UPI", `=SUMIFS('${receipts}'!${amountColumn}:${amountColumn},'${receipts}'!${modeColumn}:${modeColumn},"UPI",'${receipts}'!${loggedAtColumn}:${loggedAtColumn},">="&TODAY(),'${receipts}'!${loggedAtColumn}:${loggedAtColumn},"<"&TODAY()+1)`, `=SUMIF('${receipts}'!${modeColumn}:${modeColumn},"UPI",'${receipts}'!${amountColumn}:${amountColumn})`],
      ["Grand Total", "=SUM(B2:B3)", "=SUM(C2:C3)"],
    ] });
    await this.sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: temple.sheetId,
      requestBody: { valueInputOption: "RAW", data },
    });
    return columns;
  }

  async synchronizeSchema(temple: Temple): Promise<void> {
    await this.authSession.ready();
    await this.synchronizeSchemaAndGetColumns(temple);
  }

  async appendReceiptIfAbsent(temple: Temple, receipt: Receipt): Promise<void> {
    await this.authSession.ready();
    // A receipt may contain fields added after the spreadsheet was created.
    // Re-applying the current schema is idempotent and guarantees those stable
    // columns exist before the row is appended.
    const columns = await this.synchronizeSchemaAndGetColumns(temple);
    const codeColumn = columns.get(CODE_KEY)!;
    const codes = await this.sheets.spreadsheets.values.get({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!${columnName(codeColumn)}:${columnName(codeColumn)}`,
    });
    if ((codes.data.values ?? []).some((row) => row[0] === receipt.code)) return;
    const width = Math.max(...columns.values()) + 1;
    const row = Array.from<string | number>({ length: width }).fill("");
    row[codeColumn] = receipt.code;
    row[columns.get(LOGGED_AT_KEY)!] = receipt.createdAt.getTime() / 86_400_000 + 25_569 + 5.5 / 24;
    row[columns.get(DELIVERED_KEY)!] = "N";
    row[columns.get(ADDED_BY_KEY)!] = receipt.createdByName ?? "";
    for (const field of receipt.schema.fields) {
      const column = columns.get(`field:${field.key}`);
      if (column !== undefined) row[column] = receipt.data.values[field.key] ?? "";
    }
    await this.sheets.spreadsheets.values.append({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!A:ZZ`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [row] },
    });
  }

  async markDelivered(temple: Temple, receiptCode: string): Promise<void> {
    await this.authSession.ready();
    const columns = await this.ensureColumnBindings(temple.sheetId, temple.schema.fields);
    const codeColumn = columns.get(CODE_KEY)!;
    const deliveredColumn = columns.get(DELIVERED_KEY)!;
    const response = await this.sheets.spreadsheets.values.get({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!${columnName(codeColumn)}:${columnName(codeColumn)}`,
    });
    const rowIndex = (response.data.values ?? []).findIndex((row) => row[0] === receiptCode);
    if (rowIndex < 0) return;
    await this.sheets.spreadsheets.values.update({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!${columnName(deliveredColumn)}${rowIndex + 1}`,
      valueInputOption: "RAW",
      requestBody: { values: [["Y"]] },
    });
  }

  async snapshot(temple: Temple): Promise<LedgerSnapshot> {
    await this.authSession.ready();
    await this.synchronizeSchemaAndGetColumns(temple);
    const response = await this.sheets.spreadsheets.values.get({
      spreadsheetId: temple.sheetId,
      range: `'${this.config.tabs.receipts}'!A:ZZ`,
      valueRenderOption: "FORMATTED_VALUE",
      dateTimeRenderOption: "FORMATTED_STRING",
    });
    const rows = (response.data.values ?? []).map((row) => row.map((value) =>
      typeof value === "number" || typeof value === "string" ? value : String(value ?? ""),
    ));
    return { rows };
  }

  async verifyAccess(sheetId: string): Promise<void> {
    await this.authSession.ready();
    await this.sheets.spreadsheets.get({ spreadsheetId: sheetId, fields: "spreadsheetId" });
  }
}

export class GoogleLedger implements Ledger, GoogleLedgerAccess {
  constructor(
    private readonly config: AppConfig["google"],
    private readonly timezone: string,
    private readonly tokens: GoogleTokenVault,
  ) {}

  async createTempleLedger(temple: Temple, fields: ReceiptFieldDefinition[]): Promise<{ sheetId: string; driveFolderId: string }> {
    return this.run(temple, (client) => client.createTempleLedger(temple.name, fields));
  }
  async findLedgerFolderId(temple: Temple): Promise<string> {
    try {
      return await this.run(temple, (client) => client.findLedgerFolderId(temple.sheetId));
    } catch (error) {
      if (error instanceof GoogleAuthorizationRequiredError) throw error;
      if (isGoogleResourceNotFound(error)) throw new GoogleSheetNotFoundError(error);
      throw error;
    }
  }
  appendReceiptIfAbsent(temple: Temple, receipt: Receipt): Promise<void> { return this.run(temple, (client) => client.appendReceiptIfAbsent(temple, receipt)); }
  markDelivered(temple: Temple, receiptCode: string): Promise<void> { return this.run(temple, (client) => client.markDelivered(temple, receiptCode)); }
  synchronizeSchema(temple: Temple): Promise<void> { return this.run(temple, (client) => client.synchronizeSchema(temple)); }
  snapshot(temple: Temple): Promise<LedgerSnapshot> { return this.run(temple, (client) => client.snapshot(temple)); }
  async verify(temple: Temple): Promise<void> {
    if (!temple.sheetId) return Promise.reject(new Error("The temple does not have a configured Google Sheet"));
    try {
      await this.run(temple, (client) => client.verifyAccess(temple.sheetId));
    } catch (error) {
      if (error instanceof GoogleAuthorizationRequiredError) throw error;
      if (isGoogleResourceNotFound(error)) throw new GoogleSheetNotFoundError(error);
      throw error;
    }
  }

  private async run<T>(temple: Temple, action: (client: GoogleLedgerClient) => Promise<T>): Promise<T> {
    try {
      const refreshToken = await this.tokens.get(temple.id);
      if (!refreshToken) throw new GoogleAuthorizationRequiredError();
      const client = new GoogleLedgerClient(
        this.config, this.timezone, refreshToken, (rotated) => this.tokens.put(temple.id, rotated),
      );
      return await action(client);
    }
    catch (error) {
      if (isGoogleAuthorizationFailure(error)) {
        await this.tokens.delete(temple.id);
        throw new GoogleAuthorizationRequiredError(error);
      }
      throw error;
    }
  }
}
