import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { CONVERSATIONS } from "../../src/telegram/interactions/registry";
import { TELEGRAM_PIPELINE } from "../../src/telegram/pipeline";

test("persistent Telegram conversation names remain compatible", () => {
  assert.deepEqual(CONVERSATIONS, [
    "register",
    "details",
    "photo",
    "query",
    "completeDraft",
    "editField",
    "addSchemaField",
    "editSchemaField",
  ]);
});

test("Telegram middleware order remains explicit and compatible", () => {
  assert.deepEqual(TELEGRAM_PIPELINE, [
    "system-events",
    "access-control",
    "refresh-command-menu",
    "reset-active-conversation",
    "persistent-conversation-storage",
    "conversation-registry",
    "member-events",
    "commands",
    "buttons",
    "error-handler",
  ]);
});

async function typescriptFiles(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? typescriptFiles(path) : entry.name.endsWith(".ts") ? [path] : [];
  }));
  return nested.flat();
}

test("feature operations do not import Telegram, databases, provider SDKs, or platform adapters", async () => {
  for (const file of await typescriptFiles("src/features")) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /from ["'](?:grammy|mongodb|googleapis|\.\.\/\.\.\/platform)/, file);
  }
});

test("source imports remain extensionless and test folders mirror feature folders", async () => {
  for (const file of await typescriptFiles("src")) {
    assert.doesNotMatch(await readFile(file, "utf8"), /from ["'][^"']+\.js["']/, file);
  }
  const sourceFeatures = (await readdir("src/features", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const testFeatures = (await readdir("tests/features", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.deepEqual(testFeatures, sourceFeatures);
});
