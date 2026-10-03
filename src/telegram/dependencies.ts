import type { AppConfig } from "../types/config.js";
import type { ConversationStateRepository, DraftRepository, GroupMigration, QrGenerator, ReceiptReader, ReceiptRepository, TempleRepository } from "../services/contracts.js";
import type { DeliveryService, QueryService, ReceiptService, SchemaService, StatusService, TempleService } from "../services/mandirdesk.js";
import type { CommandMenu } from "./menus.js";
import type { GroupFieldResolver } from "../services/group-fields.js";
import type { GoogleTokenVault } from "../services/contracts.js";
import type { GoogleLoginService } from "../integrations/google-login.js";

export interface BotDependencies {
  config: AppConfig;
  temples: TempleRepository;
  drafts: DraftRepository;
  receipts: ReceiptRepository;
  conversations: ConversationStateRepository;
  receiptReader: ReceiptReader;
  qr: QrGenerator;
  commandMenu: CommandMenu;
  groupMigration: GroupMigration;
  groupFields: GroupFieldResolver;
  googleTokens: GoogleTokenVault;
  googleLogin: GoogleLoginService;
  templeService: TempleService;
  receiptService: ReceiptService;
  deliveryService: DeliveryService;
  statusService: StatusService;
  queryService: QueryService;
  schemaService: SchemaService;
}
