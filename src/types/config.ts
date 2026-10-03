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
    };
  };
  google: {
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
    ["GOOGLE_DRIVE_FOLDER_ID", config.google.driveFolderId],
    ["OPENROUTER_API_KEY", config.openRouter.apiKey],
  ];
  if (config.google.authMode === "oauth") {
    required.push(
      ["GOOGLE_CLIENT_ID", config.google.clientId],
      ["GOOGLE_CLIENT_SECRET", config.google.clientSecret],
      ["GOOGLE_REFRESH_TOKEN", config.google.refreshToken],
    );
  } else if (config.google.authMode === "service_account") {
    required.push(
      ["GOOGLE_SERVICE_ACCOUNT_EMAIL", config.google.serviceAccountEmail],
      ["GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY", config.google.serviceAccountPrivateKey],
    );
  } else {
    throw new Error("GOOGLE_AUTH_MODE must be oauth or service_account");
  }
  const missing = required.filter(([, value]) => value.trim() === "").map(([name]) => name);
  if (missing.length > 0) throw new Error(`Missing configuration: ${missing.join(", ")}`);
  return config;
}
