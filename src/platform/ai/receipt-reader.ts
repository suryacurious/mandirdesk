import type { AppConfig } from "../../types/config";
import type { ReceiptReader } from "../../types/integrations";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../../types/receipt";
import { normalizeFieldValue } from "../../types/receipt-fields";

interface OpenRouterResponse { choices?: Array<{ message?: { content?: string } }> }
type RawValues = Record<string, unknown>;

function identifier(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function parseObject(content: string): RawValues {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("OCR response did not contain a JSON object");
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as RawValues;
  for (const key of ["fields", "values", "data"]) {
    const nested = parsed[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested as RawValues;
  }
  return parsed;
}

function rawFieldValue(values: RawValues, field: ReceiptFieldDefinition): unknown {
  if (values[field.key] !== undefined) return values[field.key];
  const aliases = new Set([identifier(field.key), identifier(field.label)]);
  return Object.entries(values).find(([key]) => aliases.has(identifier(key)))?.[1];
}

export class OpenRouterReceiptReader implements ReceiptReader {
  constructor(
    private readonly config: AppConfig["openRouter"],
    private readonly http: typeof fetch = fetch,
  ) {}

  async read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>> {
    const active = fields.filter((field) => field.active);
    const first = await this.request(image, mimeType, active, this.config.basePrompt, this.config.receiptModel);
    if (!first) return {};
    const result = this.normalize(first, active);
    const numericFields = active.filter((field) => field.key === "receiptNo" || field.type === "number");
    if (numericFields.length === 0) return result;
    const numeric = await this.request(
      image,
      mimeType,
      numericFields,
      "Read only the handwritten receipt number and numeric money fields from the receipt. Use the printed labels and boxes as location anchors. Return no other fields and never infer a digit.",
      this.config.numericReceiptModel,
    );
    return numeric ? { ...result, ...this.normalize(numeric, numericFields) } : result;
  }

  private normalize(values: RawValues, fields: ReceiptFieldDefinition[]): Partial<Record<string, ReceiptFieldValue>> {
    const result: Partial<Record<string, ReceiptFieldValue>> = {};
    for (const field of fields) {
      const value = rawFieldValue(values, field);
      if (typeof value !== "string" && typeof value !== "number") continue;
      const normalized = normalizeFieldValue(field, String(value), true);
      if (normalized !== undefined && normalized !== "") result[field.key] = normalized;
    }
    return result;
  }

  private async request(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[], prompt: string, model: string): Promise<RawValues | undefined> {
    const requested = fields.map((field) => ({
      key: field.key, label: field.label, type: field.type, hint: field.ocrHint, choices: field.choices,
    }));
    const exactKeys = Object.fromEntries(fields.map((field) => [field.key, null]));
    try {
      const response = await this.http(this.config.apiUrl, {
        method: "POST",
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": this.config.referer,
          "X-Title": this.config.appTitle,
        },
        body: JSON.stringify({
          model,
          temperature: this.config.temperature,
          max_tokens: this.config.maxTokens,
          reasoning: { enabled: this.config.reasoningEnabled },
          messages: [{ role: "user", content: [
            {
              type: "text",
              text: `${prompt}\nMap all visible handwritten values to every matching configured field below. Return only one flat JSON object using these exact keys: ${JSON.stringify(exactKeys)}. Preserve handwritten text in its original script. Use a number for number fields. Use null or omit a key only when its value is genuinely unreadable.\nConfigured field instructions: ${JSON.stringify(requested)}`,
            },
            { type: "image_url", image_url: { url: `data:${mimeType};base64,${image.toString("base64")}` } },
          ] }],
        }),
      });
      if (!response.ok) {
        console.error(`OpenRouter OCR request failed with HTTP ${response.status}`);
        return undefined;
      }
      const payload = (await response.json()) as OpenRouterResponse;
      const content = payload.choices?.[0]?.message?.content;
      if (!content) throw new Error("OCR response was empty");
      return parseObject(content);
    } catch (error) {
      console.error("OpenRouter OCR response could not be processed", error instanceof Error ? error.message : "unknown error");
      return undefined;
    }
  }
}
