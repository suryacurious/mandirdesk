import type { Api } from "grammy";

export const REGISTERED_PUBLIC_COMMANDS = [
  { command: "help", description: "Available commands" },
  { command: "adddetails", description: "Guided receipt entry" },
  { command: "addphoto", description: "Read a receipt photo" },
  { command: "status", description: "Today's IST totals" },
] as const;

export async function syncGlobalCommands(api: Api): Promise<void> {
  await Promise.all([
    api.setMyCommands([{ command: "help", description: "Available commands" }], { scope: { type: "all_group_chats" } }),
    api.setMyCommands([
      { command: "help", description: "Available commands" },
      { command: "register", description: "Register this temple group" },
    ], { scope: { type: "all_chat_administrators" } }),
    api.setMyCommands([], { scope: { type: "all_private_chats" } }),
  ]);
}

export async function syncTempleCommands(api: Api, groupChatId: string): Promise<void> {
  const chatId = Number(groupChatId);
  await Promise.all([
    api.setMyCommands(REGISTERED_PUBLIC_COMMANDS, { scope: { type: "chat", chat_id: chatId } }),
    api.setMyCommands([...REGISTERED_PUBLIC_COMMANDS, { command: "settings", description: "Receipt fields and ledger" }], {
      scope: { type: "chat_administrators", chat_id: chatId },
    }),
  ]);
}
