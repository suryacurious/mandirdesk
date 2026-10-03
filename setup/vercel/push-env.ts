import { spawn } from "node:child_process";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { readConfig } from "../../src/load-config.js";

type VariableGroup = "app" | "telegram" | "mongo" | "google" | "vault" | "gemini" | "openrouter";

interface VercelVariable {
  group: VariableGroup;
  name: string;
  value: string;
  secret: boolean;
}

const config = readConfig();
const variables: VercelVariable[] = [
  { group: "app", name: "APP_BASE_URL", value: config.app.baseUrl, secret: false },
  { group: "telegram", name: "TELEGRAM_BOT_TOKEN", value: config.telegram.botToken, secret: true },
  { group: "telegram", name: "BOT_USERNAME", value: config.telegram.botUsername, secret: false },
  { group: "telegram", name: "TELEGRAM_WEBHOOK_SECRET", value: config.telegram.webhookSecret, secret: true },
  { group: "telegram", name: "TELEGRAM_REQUIRE_BOT_ADMIN", value: String(config.telegram.requireBotAdmin), secret: false },
  { group: "mongo", name: "MONGODB_URI", value: config.mongo.uri, secret: true },
  { group: "mongo", name: "MONGODB_DATABASE", value: config.mongo.databaseName, secret: false },
  { group: "vault", name: "GOOGLE_TOKEN_ENCRYPTION_KEY", value: config.vault.encryptionKey, secret: true },
  { group: "google", name: "GOOGLE_AUTH_MODE", value: config.google.authMode, secret: false },
  { group: "google", name: "GOOGLE_DRIVE_FOLDER_ID", value: config.google.driveFolderId, secret: true },
  ...(config.google.authMode === "oauth" ? [
    { group: "google" as const, name: "GOOGLE_CLIENT_ID", value: config.google.clientId, secret: true },
    { group: "google" as const, name: "GOOGLE_CLIENT_SECRET", value: config.google.clientSecret, secret: true },
    { group: "google" as const, name: "GOOGLE_REDIRECT_URI", value: config.google.redirectUri, secret: false },
    { group: "google" as const, name: "GOOGLE_REFRESH_TOKEN", value: config.google.refreshToken, secret: true },
  ] : [
    { group: "google" as const, name: "GOOGLE_SERVICE_ACCOUNT_EMAIL", value: config.google.serviceAccountEmail, secret: false },
    { group: "google" as const, name: "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY", value: config.google.serviceAccountPrivateKey, secret: true },
    ...(config.google.delegatedUserEmail ? [{
      group: "google" as const, name: "GOOGLE_DELEGATED_USER_EMAIL", value: config.google.delegatedUserEmail, secret: false,
    }] : []),
  ]),
  { group: "gemini", name: "GEMINI_API_KEY", value: config.gemini.apiKey, secret: true },
  { group: "gemini", name: "GEMINI_MODEL", value: config.gemini.model, secret: false },
  { group: "openrouter", name: "OPENROUTER_API_KEY", value: config.openRouter.apiKey, secret: true },
  { group: "openrouter", name: "OPENROUTER_RECEIPT_MODEL", value: config.openRouter.receiptModel, secret: false },
  { group: "openrouter", name: "OPENROUTER_NUMERIC_RECEIPT_MODEL", value: config.openRouter.numericReceiptModel, secret: false },
  { group: "openrouter", name: "OPENROUTER_LEDGER_QUERY_MODEL", value: config.openRouter.ledgerQueryModel, secret: false },
  { group: "openrouter", name: "OPENROUTER_REFERER", value: config.openRouter.referer, secret: false },
];

async function addProductionVariable(variable: VercelVariable): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const sensitivity = variable.secret ? "--sensitive" : "--no-sensitive";
    const child = spawn(
      "vercel",
      ["env", "add", variable.name, "production", "--force", sensitivity, "--yes"],
      { stdio: ["pipe", "inherit", "inherit"] },
    );
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Vercel CLI failed for ${variable.name} (${signal ?? `exit ${code ?? "unknown"}`})`));
    });
    child.stdin.end(`${variable.value}\n`);
  });
}

const choices: Array<{ key: string; group: VariableGroup | "all"; label: string }> = [
  { key: "1", group: "all", label: "All variables" },
  { key: "2", group: "google", label: "Google" },
  { key: "3", group: "telegram", label: "Telegram" },
  { key: "4", group: "mongo", label: "MongoDB" },
  { key: "5", group: "gemini", label: "Gemini OCR" },
  { key: "6", group: "openrouter", label: "OpenRouter fallback" },
  { key: "7", group: "app", label: "App" },
  { key: "8", group: "vault", label: "Encrypted Google token vault" },
];
const terminal = createInterface({ input: stdin, output: stdout });

try {
  console.log("Choose the Vercel Production variables to update:");
  for (const choice of choices) console.log(`  ${choice.key}. ${choice.label}`);
  const answer = (await terminal.question("Selection: ")).trim().toLowerCase();
  const choice = choices.find((item) => item.key === answer || item.group === answer);
  if (!choice) throw new Error("Choose 1-8 or enter a group name");

  const selected = choice.group === "all" ? variables : variables.filter((item) => item.group === choice.group);
  const missing = selected.filter((item) => item.value.trim() === "").map((item) => item.name);
  if (missing.length > 0) throw new Error(`Missing from .env.local: ${missing.join(", ")}`);

  for (const variable of selected) {
    await addProductionVariable(variable);
    console.log(`Updated ${variable.name}`);
  }
} finally {
  terminal.close();
}
