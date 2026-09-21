import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { readConfig } from "../../src/load-config.js";

interface OpenRouterResponse { choices?: Array<{ message?: { content?: string } }> }

const config = readConfig();
const samples = [
  { file: "IMG-20260920-WA0002.jpg", expected: { receiptNo: "29", date: null, amount: 2000, paymentMode: null } },
  { file: "IMG-20260920-WA0003.jpg", expected: { receiptNo: "46", date: "07/09/2026", amount: 1111, paymentMode: null } },
  { file: "IMG-20260920-WA0004.jpg", expected: { receiptNo: "77", date: "12/09/2026", amount: 951, paymentMode: "Cash" } },
] as const;
const candidates = process.argv.slice(2).length ? process.argv.slice(2) : [
  "dots-studio/dots-3-note-preview:free",
  "qwen/qwen3.8-27b:free",
  "google/gemma-4-31b-it:free",
  "inclusionai/ling-3.0-flash-vl:free",
];

const prompt = `Read this Telugu temple receipt and return only a flat JSON object with keys receiptNo, date, name, gotram, amount, paymentMode.
Human-verified anchors for evaluation are not included in this prompt.
- Read handwriting, using printed Telugu labels only as anchors.
- Normalize an unambiguous date to DD/MM/YYYY.
- Return amount as a number from the box after రూ.
- Map handwritten నగదు/cash to Cash. Map UPI, PhonePe, GPay, Google Pay, Paytm, or a UPI reference to UPI.
- Preserve Telugu names and gotram exactly. Use null when unreadable. Never invent text.`;

function parse(content: string): Record<string, unknown> {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end < start) return {};
  const value = JSON.parse(content.slice(start, end + 1)) as Record<string, unknown>;
  for (const key of ["fields", "values", "data"]) {
    const nested = value[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested as Record<string, unknown>;
  }
  return value;
}

function normalized(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function comparable(key: string, value: unknown): string {
  if (key !== "date") return normalized(value);
  const parts = String(value ?? "").match(/\d+/g);
  if (!parts || parts.length !== 3) return normalized(value);
  const [day, month, year] = parts;
  return `${day?.padStart(2, "0")}${month?.padStart(2, "0")}${year?.length === 2 ? `20${year}` : year}`;
}

for (const model of candidates) {
  for (const sample of samples) {
    const started = Date.now();
    try {
      const image = await readFile(resolve("images", sample.file));
    const response = await fetch(config.openRouter.apiUrl, {
      method: "POST",
      signal: AbortSignal.timeout(60_000),
      headers: {
        Authorization: `Bearer ${config.openRouter.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": config.openRouter.referer,
        "X-Title": `${config.openRouter.appTitle} benchmark`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 1600,
        reasoning: { enabled: false },
        messages: [{ role: "user", content: [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.toString("base64")}` } },
        ] }],
      }),
    });
    if (!response.ok) {
      console.log(JSON.stringify({ model, file: sample.file, status: response.status, elapsedMs: Date.now() - started }));
      continue;
    }
    const payload = (await response.json()) as OpenRouterResponse;
    const content = payload.choices?.[0]?.message?.content ?? "";
    const values = parse(content);
    const matches = Object.fromEntries(Object.entries(sample.expected).map(([key, value]) => [key, comparable(key, values[key]) === comparable(key, value)]));
    const score = Object.values(matches).filter(Boolean).length;
    console.log(JSON.stringify({
      model, file: sample.file, score: `${score}/${Object.keys(sample.expected).length}`, matches, values,
      ...(Object.keys(values).length === 0 ? { raw: content.slice(0, 1000) } : {}),
      elapsedMs: Date.now() - started,
    }, null, 2));
    } catch (error) {
      console.log(JSON.stringify({ model, file: sample.file, error: error instanceof Error ? error.message : "unknown", elapsedMs: Date.now() - started }));
    }
  }
}
