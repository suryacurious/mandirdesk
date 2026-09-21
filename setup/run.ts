import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

interface SetupAction {
  description: string;
  file: string;
}

const setupDirectory = dirname(fileURLToPath(import.meta.url));
const actions = JSON.parse(
  await readFile(resolve(setupDirectory, "actions.json"), "utf8"),
) as Record<string, SetupAction>;
const selected = process.argv[2];

if (!selected) {
  console.log("Available setup actions:");
  for (const [name, action] of Object.entries(actions)) {
    console.log(`  ${name.padEnd(20)} ${action.description}`);
  }
  console.log("\nRun: npm run setup -- <action>");
} else {
  const action = actions[selected];
  if (!action) throw new Error(`Unknown setup action: ${selected}`);
  await import(pathToFileURL(resolve(setupDirectory, action.file)).href);
}
