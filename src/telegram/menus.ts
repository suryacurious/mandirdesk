import type { Api } from "grammy";

const HELP_COMMAND = { command: "help", description: "Available commands" } as const;
export const STABLE_GROUP_COMMANDS = [HELP_COMMAND] as const;

export interface CommandMenu {
  syncGroup(groupChatId: string): Promise<void>;
  clearMemberOverride(groupChatId: string, userId: string): Promise<void>;
}

export class TelegramCommandMenu implements CommandMenu {
  constructor(private readonly api: Api) {}

  syncGlobal(): Promise<void> {
    return syncGlobalCommands(this.api);
  }

  async syncGroup(groupChatId: string): Promise<void> {
    const chatId = Number(groupChatId);
    await Promise.all([
      this.api.setMyCommands(STABLE_GROUP_COMMANDS, { scope: { type: "chat", chat_id: chatId } }),
      this.api.setMyCommands(STABLE_GROUP_COMMANDS, {
        scope: { type: "chat_administrators", chat_id: chatId },
      }),
    ]);
  }

  clearMemberOverride(groupChatId: string, userId: string): Promise<void> {
    return this.api.deleteMyCommands({
      scope: { type: "chat_member", chat_id: Number(groupChatId), user_id: Number(userId) },
    }).then(() => undefined);
  }
}

export async function syncGlobalCommands(api: Api): Promise<void> {
  await Promise.all([
    api.setMyDefaultAdministratorRights({
      rights: {
        is_anonymous: false,
        can_manage_chat: true,
        can_delete_messages: false,
        can_manage_video_chats: false,
        can_restrict_members: false,
        can_promote_members: false,
        can_change_info: false,
        can_invite_users: false,
        can_post_stories: false,
        can_edit_stories: false,
        can_delete_stories: false,
        can_send_welcome_messages: false,
      },
      for_channels: false,
    }),
    api.setMyCommands(STABLE_GROUP_COMMANDS, { scope: { type: "all_group_chats" } }),
    api.setMyCommands(STABLE_GROUP_COMMANDS, { scope: { type: "all_chat_administrators" } }),
    api.setMyCommands([], { scope: { type: "all_private_chats" } }),
  ]);
}
