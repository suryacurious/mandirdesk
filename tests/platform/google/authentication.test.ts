import assert from "node:assert/strict";
import test from "node:test";
import { createGoogleAuth, isGoogleAuthorizationFailure, isGoogleResourceNotFound, isInvalidGoogleGrant } from "../../../src/platform/google/authentication";
import { readConfig } from "../../../src/config";

test("Google OAuth uses the supplied group token and persists a rotated token", async () => {
  const saved: string[] = [];
  const client = createGoogleAuth(readConfig().google, "group-refresh-token", async (token) => { saved.push(token); });
  assert.equal(client.credentials.refresh_token, "group-refresh-token");
  client.emit("tokens", { refresh_token: "rotated-refresh-token" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved, ["rotated-refresh-token"]);
});

test("Google authorization failures exclude missing or inaccessible Sheets", () => {
  assert.equal(isGoogleAuthorizationFailure({ response: { status: 401 } }), true);
  assert.equal(isGoogleAuthorizationFailure({ errors: [{ reason: "insufficientPermissions" }] }), true);
  assert.equal(isGoogleAuthorizationFailure({ response: { status: 404 }, message: "Requested entity was not found" }), false);
  assert.equal(isGoogleResourceNotFound({ response: { status: 404 } }), true);
  assert.equal(isGoogleResourceNotFound({ response: { status: 503 } }), false);
});

test("invalid Google grants are recognized without classifying unrelated failures", () => {
  assert.equal(isInvalidGoogleGrant(new Error("invalid_grant")), true);
  assert.equal(isInvalidGoogleGrant(new Error("network unavailable")), false);
});
