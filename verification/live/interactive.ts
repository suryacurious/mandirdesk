import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { Api } from "grammy";
import { GoogleLedgerClient } from "../../src/platform/google/ledger";
import { OpenRouterReceiptReader } from "../../src/platform/ai/receipt-reader";
import { FallbackReceiptReader, GeminiReceiptReader } from "../../src/platform/ai/gemini";
import { readConfig } from "../../src/config";
import { createApplication } from "../../src/app";

const config = readConfig();
const required = [
  ["TELEGRAM_BOT_TOKEN", config.telegram.botToken],
  ["MONGODB_URI", config.mongo.uri],
  ["GOOGLE_CLIENT_ID", config.google.clientId],
  ["GOOGLE_CLIENT_SECRET", config.google.clientSecret],
] as const;
const missing = required.filter(([, value]) => !value.trim()).map(([name]) => name);
if (missing.length) throw new Error(`Add these values to .env.local first: ${missing.join(", ")}`);

const terminal = createInterface({ input: stdin, output: stdout });
const application = createApplication(config);

async function connectedGoogleToken(): Promise<string> {
  for (const temple of await application.deps.temples.list()) {
    const token = await application.deps.googleTokens.get(temple.id);
    if (token) return token;
  }
  throw new Error("Connect Google for at least one group with /reconnect first");
}

async function checkServices(): Promise<void> {
  await application.database.ping();
  await application.database.ensureIndexes(config.mongo.collections);
  console.log("✓ MongoDB connected and indexes are ready");

  const bot = await new Api(config.telegram.botToken).getMe();
  console.log(`✓ Telegram authenticated as @${bot.username}`);

  await connectedGoogleToken();
  console.log("✓ A per-group Google OAuth token is available");
}

async function readSampleReceipt(): Promise<void> {
  const directory = resolve("images");
  const name = (await readdir(directory)).find((entry) => /\.(jpe?g|png)$/i.test(entry));
  if (!name) throw new Error("No receipt image found in images/");
  const mimeType = name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
  const values = await new FallbackReceiptReader(
    new GeminiReceiptReader(config.gemini),
    new OpenRouterReceiptReader(config.openRouter),
  )
    .read(await readFile(resolve(directory, name)), mimeType, config.defaults.receiptFields);
  console.log(`OCR result for ${name}:\n${JSON.stringify(values, null, 2)}`);
}

async function createTestLedger(): Promise<void> {
  const refreshToken = await connectedGoogleToken();
  const created = await new GoogleLedgerClient(config.google, config.app.timezone, refreshToken, async () => undefined)
    .createTempleLedger("MandirDesk Playground", config.defaults.receiptFields);
  console.log(`✓ Test ledger created: https://docs.google.com/spreadsheets/d/${created.sheetId}`);
}

try {
  while (true) {
    const choice = (await terminal.question(
      "\nMandirDesk live verification\n1. Check Mongo, Telegram, and Google\n2. OCR one sample receipt\n3. Create and share a test Google ledger\n4. Run all\n0. Exit\nChoose: ",
    )).trim();
    try {
      if (choice === "0") break;
      if (choice === "1" || choice === "4") await checkServices();
      if (choice === "2" || choice === "4") await readSampleReceipt();
      if (choice === "3" || choice === "4") await createTestLedger();
      if (!["0", "1", "2", "3", "4"].includes(choice)) console.log("Choose 0, 1, 2, 3, or 4.");
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Playground check failed");
    }
  }
} finally {
  terminal.close();
  await application.database.close();
}
