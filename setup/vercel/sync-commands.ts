import { Api, GrammyError } from "grammy";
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
  let synchronized = 0;
  let inaccessible = 0;
  for (const temple of await application.deps.temples.list()) {
    try {
      const connected = temple.sheetId && await application.deps.googleTokens.get(temple.id);
      if (connected) await commandMenu.syncTemple(temple.groupChatId);
      else await commandMenu.syncLocked(temple.groupChatId);
      const administrators = await api.getChatAdministrators(Number(temple.groupChatId));
      await Promise.all(administrators.map((member) =>
        commandMenu.clearMemberOverride(temple.groupChatId, String(member.user.id)),
      ));
      synchronized += 1;
    } catch (error) {
      if (error instanceof GrammyError && (
        error.error_code === 403
        || (error.error_code === 400 && error.description === "Bad Request: chat not found")
      )) {
        inaccessible += 1;
        continue;
      }
      throw error;
    }
  }
  console.log(`Telegram command menus synchronized for ${synchronized} group(s); skipped ${inaccessible} inaccessible group(s)`);
} finally {
  await application.database.close();
}
