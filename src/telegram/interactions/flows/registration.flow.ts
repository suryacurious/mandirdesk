import type { Context } from "grammy";
import type { AppDependencies } from "../../../dependencies";
import { askText, isSingleEmail, type ConversationHandle } from "../guided-input";
import { googleAuthorizationKeyboard } from "../keyboards";

export function registrationFlow(deps: AppDependencies) {
  return async (conversation: ConversationHandle, ctx: Context): Promise<void> => {
    const name = await askText(conversation, ctx, "Send the temple name:");
    const email = await askText(conversation, ctx, "Send one Google email that should receive edit access:", isSingleEmail);
    let temple;
    try {
      temple = await conversation.external(() => deps.registration.register(String(ctx.chat?.id ?? ""), String(ctx.from?.id ?? ""), name, email));
    } catch (error) {
      console.error("Temple registration failed", error instanceof Error ? error.message : "unknown error");
      await ctx.reply("Registration failed while saving the group. Run /register to retry.");
      return;
    }
    try {
      await conversation.external(() => deps.commandMenu.syncGroup(temple.groupChatId, "locked"));
      await conversation.external(async () => {
        const administrators = await ctx.api.getChatAdministrators(ctx.chat?.id ?? 0);
        await Promise.all(administrators.map((member) =>
          deps.commandMenu.clearMemberOverride(temple.groupChatId, String(member.user.id)),
        ));
        await deps.commandMenu.clearMemberOverride(temple.groupChatId, String(ctx.from?.id ?? ""));
      });
    } catch (error) {
      console.error("Telegram command menu sync failed", error instanceof Error ? error.message : "unknown error");
    }
    const authorizationUrl = await conversation.external(() =>
      deps.googleConnection.authorizationUrl(temple, String(ctx.from?.id ?? "")),
    );
    await ctx.reply(`✅ ${temple.name} is registered for ${email}.\n\nAuthorize that exact Google account to create the ledger.`, {
      reply_markup: googleAuthorizationKeyboard(authorizationUrl),
    });
  };
}
