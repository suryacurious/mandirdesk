import type { AppConfig } from "../types/config.js";
import type { BotDependencies } from "../telegram/dependencies.js";
import { DeliveryService, QueryService, ReceiptService, SchemaService, StatusService, TempleService } from "./mandirdesk.js";
import {
  MongoConversationStateRepository, MongoDatabase, MongoDraftRepository,
  MongoReceiptRepository, MongoReceiptViewRepository, MongoRegistrationRepository,
  MongoTempleRepository, RandomIdentifier, MongoGroupMigration,
} from "../storage/mongo.js";
import { GoogleLedger } from "../integrations/google-ledger.js";
import { OpenRouterReceiptReader } from "../integrations/openrouter.js";
import { FallbackLedgerAnswerer, GeminiLedgerAnswerer, OpenRouterLedgerAnswerer } from "../integrations/openrouter-query.js";
import { FallbackReceiptReader, GeminiReceiptReader } from "../integrations/gemini.js";
import { TelegramQrGenerator } from "../integrations/qr.js";
import { SystemClock } from "./clock.js";
import { Api } from "grammy";
import { TelegramCommandMenu } from "../telegram/menus.js";
import { GroupFieldResolver } from "./group-fields.js";
import { EncryptedGoogleTokenVault, MongoEncryptedGoogleTokenStore } from "../integrations/google-token-vault.js";
import { GoogleLoginService } from "../integrations/google-login.js";

export interface Application { deps: BotDependencies; database: MongoDatabase }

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
  const googleTokens = new EncryptedGoogleTokenVault(
    new MongoEncryptedGoogleTokenStore(database, names.googleTokens),
    config.vault.encryptionKey,
  );
  const ledger = new GoogleLedger(config.google, config.app.timezone, googleTokens);
  const receiptReader = new FallbackReceiptReader(
    new GeminiReceiptReader(config.gemini),
    new OpenRouterReceiptReader(config.openRouter),
  );
  const commandMenu = new TelegramCommandMenu(new Api(config.telegram.botToken));
  const groupMigration = new MongoGroupMigration(database, names);
  const groupFields = new GroupFieldResolver(config.defaults.receiptFields);
  const templeService = new TempleService(config, temples, registrations, ledger, ids, clock);
  const googleLogin = new GoogleLoginService(config, temples, googleTokens, templeService);
  return {
    database,
    deps: {
      config, temples, drafts, receipts, conversations, receiptReader, commandMenu, groupMigration, groupFields, googleTokens, googleLogin,
      qr: new TelegramQrGenerator(config.telegram.botUsername),
      templeService,
      receiptService: new ReceiptService(drafts, receipts, ledger, ids, clock, groupFields),
      deliveryService: new DeliveryService(temples, receipts, views, ledger, clock),
      statusService: new StatusService(receipts, clock),
      queryService: new QueryService(ledger, new FallbackLedgerAnswerer(
        new GeminiLedgerAnswerer(config.gemini, config.openRouter.queryPrompt),
        new OpenRouterLedgerAnswerer(config.openRouter),
      )),
      schemaService: new SchemaService(temples, ledger, [config.google.metadataColumns.addedBy], groupFields),
    },
  };
}
