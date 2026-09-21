import type { Api } from "grammy";

export const REGISTERED_PUBLIC_COMMANDS = [
  { command: "help", description: "Available commands" },
  { command: "adddetails", description: "Guided receipt entry" },
  { command: "addphoto", description: "Read a receipt photo" },
  { command: "status", description: "Today's IST totals" },
] as const;
const HELP_COMMAND = { command: "help", description: "Available commands" } as const;
const REGISTER_COMMAND = { command: "register", description: "Register this temple group" } as const;
const SETTINGS_COMMAND = { command: "settings", description: "Receipt fields and ledger" } as const;

export interface CommandMenu {
  syncTemple(groupChatId: string): Promise<void>;
  syncMember(groupChatId: string, userId: string, registered: boolean, administrator: boolean): Promise<void>;
}

export class TelegramCommandMenu implements CommandMenu {
  constructor(private readonly api: Api) {}

  syncGlobal(): Promise<void> {
    return syncGlobalCommands(this.api);
  }

  syncTemple(groupChatId: string): Promise<void> {
    return syncTempleCommands(this.api, groupChatId);
  }

  syncMember(groupChatId: string, userId: string, registered: boolean, administrator: boolean): Promise<void> {
    const commands = registered
      ? [...REGISTERED_PUBLIC_COMMANDS, ...(administrator ? [SETTINGS_COMMAND] : [])]
      : [HELP_COMMAND, ...(administrator ? [REGISTER_COMMAND] : [])];
    return this.api.setMyCommands(commands, {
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
    api.setMyCommands([HELP_COMMAND], { scope: { type: "all_group_chats" } }),
    api.setMyCommands([HELP_COMMAND, REGISTER_COMMAND], { scope: { type: "all_chat_administrators" } }),
    api.setMyCommands([], { scope: { type: "all_private_chats" } }),
  ]);
}

export async function syncTempleCommands(api: Api, groupChatId: string): Promise<void> {
  const chatId = Number(groupChatId);
  await Promise.all([
    api.setMyCommands(REGISTERED_PUBLIC_COMMANDS, { scope: { type: "chat", chat_id: chatId } }),
    api.setMyCommands([...REGISTERED_PUBLIC_COMMANDS, SETTINGS_COMMAND], {
      scope: { type: "chat_administrators", chat_id: chatId },
    }),
  ]);
}
