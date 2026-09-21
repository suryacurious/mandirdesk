import type { AppConfig } from "../types/config.js";
import type { ReceiptReader } from "../services/contracts.js";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../types/receipt.js";
import { normalizeFieldValue } from "../types/receipt-fields.js";

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  error?: { message?: string };
}
type RawValues = Record<string, unknown>;

export class ReceiptReaderUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "ReceiptReaderUnavailableError"; }
}

function identifier(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function parseObject(content: string): RawValues {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new ReceiptReaderUnavailableError("Gemini OCR returned malformed JSON");
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as RawValues;
    for (const key of ["fields", "values", "data"]) {
      const nested = parsed[key];
      if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested as RawValues;
    }
    return parsed;
  } catch {
    throw new ReceiptReaderUnavailableError("Gemini OCR returned malformed JSON");
  }
}

function rawFieldValue(values: RawValues, field: ReceiptFieldDefinition): unknown {
  if (values[field.key] !== undefined) return values[field.key];
  const aliases = new Set([identifier(field.key), identifier(field.label)]);
  return Object.entries(values).find(([key]) => aliases.has(identifier(key)))?.[1];
}

export class GeminiReceiptReader implements ReceiptReader {
  constructor(private readonly config: AppConfig["gemini"]) {}

  async read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>> {
    if (!this.config.apiKey.trim()) throw new ReceiptReaderUnavailableError("Gemini OCR is not configured");
    const active = fields.filter((field) => field.active);
    const requested = active.map((field) => ({
      key: field.key, label: field.label, type: field.type, hint: field.ocrHint, choices: field.choices,
    }));
    const exactKeys = Object.fromEntries(active.map((field) => [field.key, null]));
    const instruction = `${this.config.basePrompt}\nMap all visible handwritten values to every matching configured field below. Return only one flat JSON object using these exact keys: ${JSON.stringify(exactKeys)}. Preserve handwritten text in its original script. Use a number for money. Use null or omit a key only when its value is genuinely unreadable.\nConfigured field instructions: ${JSON.stringify(requested)}`;
    let response: Response;
    try {
      response = await fetch(`${this.config.apiUrl}/models/${encodeURIComponent(this.config.model)}:generateContent`, {
        method: "POST",
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.config.apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [
            { text: instruction },
            { inlineData: { mimeType, data: image.toString("base64") } },
          ] }],
          generationConfig: {
            temperature: this.config.temperature,
            maxOutputTokens: this.config.maxTokens,
            responseMimeType: "application/json",
          },
        }),
      });
    } catch (error) {
      throw new ReceiptReaderUnavailableError(`Gemini OCR request failed: ${error instanceof Error ? error.message : "network error"}`);
    }
    let payload: GeminiResponse;
    try {
      payload = (await response.json()) as GeminiResponse;
    } catch {
      throw new ReceiptReaderUnavailableError(`Gemini OCR returned an invalid HTTP ${response.status} response`);
    }
    if (!response.ok) {
      const detail = payload.error?.message?.trim();
      throw new ReceiptReaderUnavailableError(
        `Gemini OCR request failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
      );
    }
    const content = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("");
    if (!content) throw new ReceiptReaderUnavailableError("Gemini OCR response was empty");
    const values = parseObject(content);
    const result: Partial<Record<string, ReceiptFieldValue>> = {};
    for (const field of active) {
      const value = rawFieldValue(values, field);
      if (typeof value !== "string" && typeof value !== "number") continue;
      const normalized = normalizeFieldValue(field, String(value));
      if (normalized !== undefined && normalized !== "") result[field.key] = normalized;
    }
    return result;
  }
}

export class FallbackReceiptReader implements ReceiptReader {
  constructor(private readonly primary: ReceiptReader, private readonly fallback: ReceiptReader) {}

  async read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>> {
    try {
      return await this.primary.read(image, mimeType, fields);
    } catch (error) {
      console.error("Primary OCR unavailable; using fallback", error instanceof Error ? error.message : "unknown error");
      return this.fallback.read(image, mimeType, fields);
    }
  }
}
