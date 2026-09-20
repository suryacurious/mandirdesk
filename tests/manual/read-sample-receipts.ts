import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { readConfig } from "../../src/load-config.js";
import { OpenRouterReceiptReader } from "../../src/integrations/openrouter.js";

const config = readConfig();
if (!config.openRouter.apiKey) throw new Error("Set OPENROUTER_API_KEY before running sample OCR");
const reader = new OpenRouterReceiptReader(config.openRouter);
const imageDirectory = resolve("images");
const names = (await readdir(imageDirectory)).filter((name) => /\.(jpe?g|png)$/i.test(name)).sort();

for (const name of names) {
  const image = await readFile(resolve(imageDirectory, name));
  const mimeType = name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
  const values = await reader.read(image, mimeType, config.defaults.receiptFields);
  console.log(JSON.stringify({ file: name, values }, null, 2));
}
