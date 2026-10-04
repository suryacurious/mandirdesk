import { createServer } from "node:http";
import { Bot, webhookCallback } from "grammy";
import type { UserFromGetMe } from "grammy/types";

const botInfo: UserFromGetMe = {
  id: 100,
  is_bot: true,
  first_name: "MandirDesk",
  username: "MandirDeskTestBot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};
const bot = new Bot("test-token", { botInfo });
let received = false;
bot.command("help", () => { received = true; });
const handle = webhookCallback(bot, "http");
const server = createServer(handle);

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Local webhook server did not start");

try {
  const response = await fetch(`http://127.0.0.1:${address.port}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      update_id: 1,
      message: {
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
        chat: { id: -1001, type: "group", title: "Test" },
        from: { id: 1, is_bot: false, first_name: "Tester" },
        text: "/help",
        entities: [{ offset: 0, length: 5, type: "bot_command" }],
      },
    }),
  });
  if (!response.ok || !received) throw new Error(`Webhook smoke test failed with HTTP ${response.status}`);
  console.log("Local webhook smoke test passed");
} finally {
  server.close();
}
