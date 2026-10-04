import type { Context } from "grammy";
import type { AppDependencies } from "../../../dependencies";
import { showDraftReview } from "../cleanup";
import { collectFields } from "../field-input";
import { forceReplyOptions, telegramDisplayName, type ConversationHandle } from "../guided-input";

export function receiptPhotoFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context): Promise<void> => {
    const prompt = await ctx.reply("Send the receipt photo as a reply to this message:", forceReplyOptions(ctx));
    const photoCtx = await conversation.waitUntil(
      (candidate) => candidate.from?.id === ctx.from?.id && Boolean(candidate.msg?.photo) && candidate.msg?.reply_to_message?.message_id === prompt.message_id,
      { otherwise: () => conversation.skip({ next: true }) },
    );
    const best = photoCtx.msg?.photo?.at(-1);
    if (!best) return;
    await photoCtx.reply("Reading receipt…");
    const file = await photoCtx.api.getFile(best.file_id);
    const temple = await conversation.external(() => deps.temples.findByGroupChatId(String(ctx.chat?.id ?? "")));
    if (!temple) return;
    const values = await conversation.external(async () => {
      if (!file.file_path) return {};
      const image = await deps.telegramFiles.download(file.file_path);
      if (!image) return {};
      return deps.receiptReader.read(image, "image/jpeg", deps.groupFields.active(temple));
    });
    const missing = deps.groupFields.active(temple).filter((field) => values[field.key] === undefined || values[field.key] === "");
    if (missing.length > 0) {
      await photoCtx.reply(`I couldn't read ${missing.map((field) => field.label).join(", ")}. I'll guide you through them now.`);
    }
    const completedValues = await collectFields(conversation, photoCtx, missing, values, deps.config.app.timezone);
    const draft = await conversation.external(async () => {
      const freshTemple = await deps.temples.findByGroupChatId(String(ctx.chat?.id ?? ""));
      if (!freshTemple) throw new Error("Temple not found");
      return deps.receiptDrafts.start(freshTemple, String(ctx.from?.id ?? ""), telegramDisplayName(ctx), completedValues);
    });
    await showDraftReview(conversation, deps, photoCtx, draft);
  };
}
