import type { Context, MiddlewareFn } from "grammy";
import { createConversation, type ConversationFlavor } from "@grammyjs/conversations";
import type { AppDependencies } from "../../dependencies";
import { queryFlow } from "./flows/query.flow";
import { receiptDetailsFlow } from "./flows/receipt-details.flow";
import { completeReceiptFlow, editReceiptFieldFlow } from "./flows/receipt-edit.flow";
import { receiptPhotoFlow } from "./flows/receipt-photo.flow";
import { registrationFlow } from "./flows/registration.flow";
import { addSettingsFieldFlow, editSettingsFieldFlow } from "./flows/settings.flow";

export const CONVERSATIONS = [
  "register",
  "details",
  "photo",
  "query",
  "completeDraft",
  "editField",
  "addSchemaField",
  "editSchemaField",
] as const;

export type ConversationName = typeof CONVERSATIONS[number];

/** Registers every persistent conversation name without hiding its order or implementation. */
export function conversationMiddleware(deps: AppDependencies): MiddlewareFn<ConversationFlavor<Context>>[] {
  return [
    createConversation(registrationFlow(deps), { id: "register", parallel: true }),
    createConversation(receiptDetailsFlow(deps), { id: "details", parallel: true }),
    createConversation(receiptPhotoFlow(deps), { id: "photo", parallel: true }),
    createConversation(queryFlow(deps), { id: "query", parallel: true }),
    createConversation(completeReceiptFlow(deps), { id: "completeDraft", parallel: true }),
    createConversation(editReceiptFieldFlow(deps), { id: "editField", parallel: true }),
    createConversation(addSettingsFieldFlow(deps), { id: "addSchemaField", parallel: true }),
    createConversation(editSettingsFieldFlow(deps), { id: "editSchemaField", parallel: true }),
  ];
}
