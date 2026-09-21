import { Api } from "grammy";
import { loadConfig } from "../../src/load-config.js";
import { createApplication } from "../../src/services/container.js";
import { TelegramCommandMenu } from "../../src/telegram/menus.js";

const appConfig = loadConfig();
const application = createApplication(appConfig);
const api = new Api(appConfig.telegram.botToken);
const commandMenu = new TelegramCommandMenu(api);

try {
  await application.database.ensureIndexes();
  await commandMenu.syncGlobal();
  for (const temple of await application.deps.temples.list()) {
    await commandMenu.syncTemple(temple.groupChatId);
    const administrators = await api.getChatAdministrators(Number(temple.groupChatId));
    await Promise.all(administrators.map((member) =>
      commandMenu.clearMemberOverride(temple.groupChatId, String(member.user.id)),
    ));
  }
  console.log("Telegram command menus synchronized");
} finally {
  await application.database.close();
}
