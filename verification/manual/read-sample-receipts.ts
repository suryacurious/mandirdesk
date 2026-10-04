import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { readConfig } from "../../src/config";
import { OpenRouterReceiptReader } from "../../src/platform/ai/receipt-reader";
import { FallbackReceiptReader, GeminiReceiptReader } from "../../src/platform/ai/gemini";

const config = readConfig();
if (!config.gemini.apiKey && !config.openRouter.apiKey) throw new Error("Set GEMINI_API_KEY or OPENROUTER_API_KEY before running sample OCR");
const reader = new FallbackReceiptReader(
  new GeminiReceiptReader(config.gemini),
  new OpenRouterReceiptReader(config.openRouter),
);
const imageDirectory = resolve("images");
const names = (await readdir(imageDirectory)).filter((name) => /\.(jpe?g|png)$/i.test(name)).sort();

for (const name of names) {
  const image = await readFile(resolve(imageDirectory, name));
  const mimeType = name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
  const values = await reader.read(image, mimeType, config.defaults.receiptFields);
  console.log(JSON.stringify({ file: name, values }, null, 2));
}
