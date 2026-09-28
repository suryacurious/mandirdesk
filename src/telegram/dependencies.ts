import type { AppConfig } from "../types/config.js";
import type { ConversationStateRepository, DraftRepository, GroupMigration, QrGenerator, ReceiptReader, ReceiptRepository, TempleRepository } from "../services/contracts.js";
import type { DeliveryService, QueryService, ReceiptService, SchemaService, StatusService, TempleService } from "../services/mandirdesk.js";
import type { CommandMenu } from "./menus.js";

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
  templeService: TempleService;
  receiptService: ReceiptService;
  deliveryService: DeliveryService;
  statusService: StatusService;
  queryService: QueryService;
  schemaService: SchemaService;
}
