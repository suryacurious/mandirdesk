import type { Context } from "grammy";
import type { AppDependencies } from "../../../dependencies";
import { activeFields } from "../../../types/receipt-fields";
import { showDraftReview } from "../cleanup";
import { askField, collectFields } from "../field-input";
import type { ConversationHandle } from "../guided-input";

export function completeReceiptFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context, draftId: string): Promise<void> => {
    const draft = await conversation.external(() => deps.drafts.find(draftId));
    if (!draft) return;
    const missing = activeFields(draft.schema).filter((field) =>
      draft.data.values[field.key] === undefined || (field.required && draft.data.values[field.key] === ""),
    );
    if (missing.length === 0) return;
    const values = await collectFields(conversation, ctx, missing, draft.data.values, deps.config.app.timezone);
    let updated = draft;
    for (const field of missing) {
      const next = await conversation.external(() => deps.receiptDrafts.setValue(draft.id, field.key, values[field.key] ?? ""));
      if (next) updated = next;
    }
    await showDraftReview(conversation, deps, ctx, updated);
  };
}

export function editReceiptFieldFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context, draftId: string, key: string): Promise<void> => {
    const draft = await conversation.external(() => deps.drafts.find(draftId));
    const field = draft?.schema.fields.find((candidate) => candidate.key === key);
    if (!draft || !field) return;
    const value = await askField(conversation, ctx, { ...field, required: true }, deps.config.app.timezone);
    const updated = await conversation.external(() => deps.receiptDrafts.setValue(draftId, key, value));
    if (updated) await showDraftReview(conversation, deps, ctx, updated);
  };
}
