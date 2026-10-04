import { GoogleAccessChecker } from "../../src/platform/google/access-check";
import { loadConfig } from "../../src/config";
import { createApplication } from "../../src/app";

const config = loadConfig();
const application = createApplication(config);
try {
  const temples = await application.deps.temples.list();
  let checked = false;
  for (const temple of temples) {
    if (!temple.driveFolderId) continue;
    const refreshToken = await application.deps.googleTokens.get(temple.id);
    if (!refreshToken) continue;
    await new GoogleAccessChecker(config.google).verify(refreshToken, temple.driveFolderId);
    checked = true;
    break;
  }
  if (!checked) throw new Error("No connected Google group is available for the access check");
  console.log("Full Google access check passed: per-group OAuth refresh, folder access, create, and delete");
} finally {
  await application.database.close();
}
