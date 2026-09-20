import type { AppConfig } from "../types/config.js";
import type { ConversationStateRepository, DraftRepository, QrGenerator, ReceiptReader, ReceiptRepository, TempleRepository } from "../services/contracts.js";
import type { DeliveryService, ReceiptService, SchemaService, StatusService, TempleService } from "../services/mandirdesk.js";

export interface BotDependencies {
  config: AppConfig;
  temples: TempleRepository;
  drafts: DraftRepository;
  receipts: ReceiptRepository;
  conversations: ConversationStateRepository;
  receiptReader: ReceiptReader;
  qr: QrGenerator;
  templeService: TempleService;
  receiptService: ReceiptService;
  deliveryService: DeliveryService;
  statusService: StatusService;
  schemaService: SchemaService;
}
