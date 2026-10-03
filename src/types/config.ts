import type { ReceiptFieldDefinition } from "./receipt.js";

export interface AppConfig {
  app: { timezone: string; baseUrl: string };
  telegram: { botToken: string; botUsername: string; webhookSecret: string; requireBotAdmin: boolean };
  mongo: {
    uri: string;
    databaseName: string;
    collections: {
      temples: string;
      drafts: string;
      receipts: string;
      conversations: string;
      views: string;
      registrations: string;
      googleTokens: string;
    };
  };
  google: {
    /** Legacy migration values; remove after every group has completed /reconnect. */
    authMode: "oauth" | "service_account";
    clientId: string;
    clientSecret: string;
    refreshToken: string;
    serviceAccountEmail: string;
    serviceAccountPrivateKey: string;
    delegatedUserEmail: string;
    driveFolderId: string;
    redirectUri: string;
    scopes: string[];
    tabs: { receipts: string; dashboard: string };
    metadataHeaders: { code: string; loggedAt: string; delivered: string; addedBy: string };
    metadataColumns: { addedBy: number };
  };
  vault: {
    encryptionKey: string;
  };
  gemini: {
    apiKey: string;
    model: string;
    apiUrl: string;
    basePrompt: string;
    requestTimeoutMs: number;
    temperature: number;
    maxTokens: number;
  };
  openRouter: {
    apiKey: string;
    receiptModel: string;
    numericReceiptModel: string;
    ledgerQueryModel: string;
    apiUrl: string;
    referer: string;
    appTitle: string;
    basePrompt: string;
    requestTimeoutMs: number;
    temperature: number;
    maxTokens: number;
    reasoningEnabled: boolean;
    queryPrompt: string;
  };
  defaults: { receiptFields: ReceiptFieldDefinition[] };
}

export function validateConfig(config: AppConfig): AppConfig {
  const required: Array<[string, string]> = [
    ["TELEGRAM_BOT_TOKEN", config.telegram.botToken],
    ["BOT_USERNAME", config.telegram.botUsername],
    ["TELEGRAM_WEBHOOK_SECRET", config.telegram.webhookSecret],
    ["APP_BASE_URL", config.app.baseUrl],
    ["MONGODB_URI", config.mongo.uri],
    ["GOOGLE_CLIENT_ID", config.google.clientId],
    ["GOOGLE_CLIENT_SECRET", config.google.clientSecret],
    ["GOOGLE_TOKEN_ENCRYPTION_KEY", config.vault.encryptionKey],
    ["OPENROUTER_API_KEY", config.openRouter.apiKey],
  ];
  const missing = required.filter(([, value]) => value.trim() === "").map(([name]) => name);
  if (missing.length > 0) throw new Error(`Missing configuration: ${missing.join(", ")}`);
  if (Buffer.from(config.vault.encryptionKey, "base64").length !== 32) {
    throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  }
  return config;
}
