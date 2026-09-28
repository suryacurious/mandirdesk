import { createServer } from "node:http";
import { google } from "googleapis";
import { readConfig } from "../../src/load-config.js";

const config = readConfig();

if (!config.google.clientId || !config.google.clientSecret) {
  throw new Error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET before running this helper");
}

const oauth = new google.auth.OAuth2(
  config.google.clientId,
  config.google.clientSecret,
  config.google.redirectUri,
);
const authorizationUrl = oauth.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: config.google.scopes,
});

console.log(`Open this URL in a browser:\n\n${authorizationUrl}\n`);

const redirect = new URL(config.google.redirectUri);
const authorizationTimeoutMs = 5 * 60 * 1000;
let timeout: NodeJS.Timeout | undefined;

function shutdown(): void {
  if (timeout) clearTimeout(timeout);
  server.close();
  server.closeAllConnections();
}

const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url ?? "/", config.google.redirectUri);
    if (requestUrl.pathname !== redirect.pathname) {
      response.writeHead(404).end();
      return;
    }
    const code = requestUrl.searchParams.get("code");
    if (!code) throw new Error(requestUrl.searchParams.get("error") ?? "Authorization code was not returned");
    const { tokens } = await oauth.getToken(code);
    if (!tokens.refresh_token) throw new Error("Google did not return a refresh token; revoke the app grant and run again");
    console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    response.once("finish", shutdown);
    response.end("MandirDesk authorization completed. You may close this tab.");
  } catch (error) {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    response.once("finish", shutdown);
    response.end(error instanceof Error ? error.message : "Authorization failed");
  }
});

server.listen(Number(redirect.port || 80), redirect.hostname, () => {
  timeout = setTimeout(() => {
    console.error("Google authorization timed out; closing the local callback server.");
    shutdown();
  }, authorizationTimeoutMs);
});

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
