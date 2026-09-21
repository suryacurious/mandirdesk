import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { google } from "googleapis";
import { Api } from "grammy";
import { GoogleLedger } from "../src/integrations/google-ledger.js";
import { OpenRouterReceiptReader } from "../src/integrations/openrouter.js";
import { FallbackReceiptReader, GeminiReceiptReader } from "../src/integrations/gemini.js";
import { readConfig } from "../src/load-config.js";
import { MongoDatabase } from "../src/storage/mongo.js";

const config = readConfig();
const required = [
  ["TELEGRAM_BOT_TOKEN", config.telegram.botToken],
  ["MONGODB_URI", config.mongo.uri],
  ["GOOGLE_CLIENT_ID", config.google.clientId],
  ["GOOGLE_CLIENT_SECRET", config.google.clientSecret],
  ["GOOGLE_REFRESH_TOKEN", config.google.refreshToken],
  ["GOOGLE_DRIVE_FOLDER_ID", config.google.driveFolderId],
] as const;
const missing = required.filter(([, value]) => !value.trim()).map(([name]) => name);
if (missing.length) throw new Error(`Add these values to .env.local first: ${missing.join(", ")}`);

const terminal = createInterface({ input: stdin, output: stdout });
const database = new MongoDatabase(config.mongo);

async function checkServices(): Promise<void> {
  await database.ping();
  await database.ensureIndexes();
  console.log("✓ MongoDB connected and indexes are ready");

  const bot = await new Api(config.telegram.botToken).getMe();
  console.log(`✓ Telegram authenticated as @${bot.username}`);

  const oauth = new google.auth.OAuth2(config.google.clientId, config.google.clientSecret, config.google.redirectUri);
  oauth.setCredentials({ refresh_token: config.google.refreshToken });
  await oauth.getAccessToken();
  console.log("✓ Google OAuth refresh token works");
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
  const email = (await terminal.question("Google email to receive editor access: ")).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address");
  const sheetId = await new GoogleLedger(config.google, config.app.timezone)
    .createTempleLedger("MandirDesk Playground", email, config.defaults.receiptFields);
  console.log(`✓ Test ledger created and shared: https://docs.google.com/spreadsheets/d/${sheetId}`);
}

try {
  while (true) {
    const choice = (await terminal.question(
      "\nMandirDesk playground\n1. Check Mongo, Telegram, and Google\n2. OCR one sample receipt\n3. Create and share a test Google ledger\n4. Run all\n0. Exit\nChoose: ",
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
  await database.close();
}
