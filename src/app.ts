import type { AppConfig } from "./types/config";
import type { AppDependencies } from "./dependencies";
import { Registration } from "./features/registration/registration";
import { GoogleConnection, MenuRefreshingGoogleTokenVault } from "./features/registration/google-connection";
import { ReceiptDrafts } from "./features/receipts/receipt-drafts";
import { ReceiptConfirmation } from "./features/receipts/receipt-confirmation";
import { ReceiptDelivery } from "./features/receipts/receipt-delivery";
import { FieldSettings } from "./features/settings/field-settings";
import { StatusReport } from "./features/status/status-report";
import { LedgerQuery } from "./features/query/ledger-query";
import {
  MongoConversationStateRepository, MongoDatabase, MongoDraftRepository,
  MongoReceiptRepository, MongoReceiptViewRepository, MongoRegistrationRepository,
  MongoTempleRepository, MongoSupergroupUpgradeStore,
} from "./platform/mongo/stores";
import { RandomIdentifier } from "./platform/identifiers";
import { GoogleLedger } from "./platform/google/ledger";
import { OpenRouterReceiptReader } from "./platform/ai/receipt-reader";
import { FallbackLedgerAnswerer, GeminiLedgerAnswerer, OpenRouterLedgerAnswerer } from "./platform/ai/ledger-answerer";
import { FallbackReceiptReader, GeminiReceiptReader } from "./platform/ai/gemini";
import { TelegramQrGenerator } from "./platform/qr";
import { SystemClock } from "./platform/clock";
import { TelegramFileClient } from "./platform/telegram-files";
import { Api } from "grammy";
import { TelegramCommandMenu } from "./telegram/command-menu";
import { GroupFieldResolver } from "./features/settings/group-fields";
import { EncryptedGoogleTokenVault, MongoEncryptedGoogleTokenStore } from "./platform/google/token-vault";
import { GoogleOAuth } from "./platform/google/login-state";

export interface Application { deps: AppDependencies; database: MongoDatabase }

export function createApplication(config: AppConfig): Application {
  const database = new MongoDatabase(config.mongo);
  const names = config.mongo.collections;
  const temples = new MongoTempleRepository(database, names.temples);
  const registrations = new MongoRegistrationRepository(database, names.registrations);
  const drafts = new MongoDraftRepository(database, names.drafts);
  const receipts = new MongoReceiptRepository(database, names.receipts);
  const views = new MongoReceiptViewRepository(database, names.views);
  const conversations = new MongoConversationStateRepository(database, names.conversations);
  const ids = new RandomIdentifier();
  const clock = new SystemClock(config.app.timezone);
  const storedGoogleTokens = new EncryptedGoogleTokenVault(
    new MongoEncryptedGoogleTokenStore(database, names.googleTokens),
    config.vault.encryptionKey,
  );
  const receiptReader = new FallbackReceiptReader(
    new GeminiReceiptReader(config.gemini),
    new OpenRouterReceiptReader(config.openRouter),
  );
  const commandMenu = new TelegramCommandMenu(new Api(config.telegram.botToken));
  const googleTokens = new MenuRefreshingGoogleTokenVault(storedGoogleTokens, temples, commandMenu);
  const ledger = new GoogleLedger(config.google, config.app.timezone, googleTokens);
  const supergroupUpgrade = new MongoSupergroupUpgradeStore(database, names);
  const groupFields = new GroupFieldResolver(config.defaults.receiptFields);
  const registration = new Registration(config, temples, registrations, ledger, ids, clock);
  const googleConnection = new GoogleConnection(temples, googleTokens, registration, new GoogleOAuth(config), ledger, commandMenu);
  const receiptDrafts = new ReceiptDrafts(drafts, ids, clock, groupFields);
  return {
    database,
    deps: {
      config, temples, drafts, receipts, conversations, receiptReader, commandMenu, supergroupUpgrade, groupFields, googleTokens, googleAccess: ledger, googleConnection,
      telegramFiles: new TelegramFileClient(config.telegram.botToken),
      qr: new TelegramQrGenerator(config.telegram.botUsername),
      registration,
      receiptDrafts,
      receiptConfirmation: new ReceiptConfirmation(drafts, receipts, ledger, clock, groupFields),
      receiptDelivery: new ReceiptDelivery(temples, receipts, views, ledger, clock),
      statusReport: new StatusReport(receipts, clock),
      ledgerQuery: new LedgerQuery(ledger, new FallbackLedgerAnswerer(
        new GeminiLedgerAnswerer(config.gemini, config.openRouter.queryPrompt),
        new OpenRouterLedgerAnswerer(config.openRouter),
      )),
      fieldSettings: new FieldSettings(temples, ledger, groupFields),
    },
  };
}
