import type { AppConfig } from "./types/config";
import type {
  ConversationStateRepository,
  DraftRepository,
  ReceiptRepository,
  SupergroupUpgradeStore,
  TempleRepository,
} from "./types/storage";
import type { CommandMenu, GoogleLedgerAccess, GoogleTokenVault, QrGenerator, ReceiptReader, TelegramFileDownloader } from "./types/integrations";
import type { Registration } from "./features/registration/registration";
import type { GoogleConnection } from "./features/registration/google-connection";
import type { ReceiptDrafts } from "./features/receipts/receipt-drafts";
import type { ReceiptConfirmation } from "./features/receipts/receipt-confirmation";
import type { ReceiptDelivery } from "./features/receipts/receipt-delivery";
import type { FieldSettings } from "./features/settings/field-settings";
import type { GroupFieldResolver } from "./features/settings/group-fields";
import type { StatusReport } from "./features/status/status-report";
import type { LedgerQuery } from "./features/query/ledger-query";

/** Shared application graph. HTTP and Telegram entrypoints receive this same object. */
export interface AppDependencies {
  config: AppConfig;
  temples: TempleRepository;
  drafts: DraftRepository;
  receipts: ReceiptRepository;
  conversations: ConversationStateRepository;
  receiptReader: ReceiptReader;
  telegramFiles: TelegramFileDownloader;
  qr: QrGenerator;
  commandMenu: CommandMenu;
  supergroupUpgrade: SupergroupUpgradeStore;
  groupFields: GroupFieldResolver;
  googleTokens: GoogleTokenVault;
  googleAccess: GoogleLedgerAccess;
  googleConnection: GoogleConnection;
  registration: Registration;
  receiptDrafts: ReceiptDrafts;
  receiptConfirmation: ReceiptConfirmation;
  receiptDelivery: ReceiptDelivery;
  statusReport: StatusReport;
  ledgerQuery: LedgerQuery;
  fieldSettings: FieldSettings;
}
