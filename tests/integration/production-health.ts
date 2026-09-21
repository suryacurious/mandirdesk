import { readConfig } from "../../src/load-config.js";

const config = readConfig();
const url = new URL("/api/health?fullAccessCheck=true", config.app.baseUrl);
const response = await fetch(url, {
  headers: { "x-mandirdesk-health-secret": config.telegram.webhookSecret },
});
const body: unknown = await response.json();
if (!response.ok) throw new Error(`Production full-access health check failed with HTTP ${response.status}`);
console.log(JSON.stringify(body));

