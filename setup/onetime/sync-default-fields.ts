import { loadConfig } from "../../src/load-config.js";
import { createApplication } from "../../src/services/container.js";

const config = loadConfig();
const application = createApplication(config);
let updated = 0;

try {
  await application.database.ensureIndexes();
  for (const temple of await application.deps.temples.list()) {
    const before = temple.schema.fields.length;
    await application.deps.schemaService.addMissingConfiguredFields(temple, config.defaults.receiptFields);
    if (temple.schema.fields.length > before) updated += 1;
  }
  console.log(`Default receipt fields synchronized for ${updated} temple(s)`);
} finally {
  await application.database.close();
}
