import { Api } from "grammy";
import { loadConfig } from "../src/load-config.js";
import { createApplication } from "../src/services/container.js";
import { syncGlobalCommands, syncTempleCommands } from "../src/telegram/menus.js";

const appConfig = loadConfig();
const application = createApplication(appConfig);
const api = new Api(appConfig.telegram.botToken);

await application.database.ensureIndexes();
await syncGlobalCommands(api);
for (const temple of await application.deps.temples.list()) {
  await syncTempleCommands(api, temple.groupChatId);
}
console.log("Telegram command menus synchronized");
