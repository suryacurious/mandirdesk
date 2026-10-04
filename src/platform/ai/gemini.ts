import type { AppConfig } from "../../types/config";
import type { ReceiptReader } from "../../types/integrations";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../../types/receipt";
import { normalizeFieldValue } from "../../types/receipt-fields";

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  error?: { message?: string };
}
interface GeminiTextRequest {
  prompt: string;
  systemPrompt?: string;
  image?: { data: Buffer; mimeType: string };
  responseMimeType?: string;
}
type RawValues = Record<string, unknown>;

export class ReceiptReaderUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "ReceiptReaderUnavailableError"; }
}

export class GeminiTextClient {
  constructor(
    protected readonly config: AppConfig["gemini"],
    private readonly http: typeof fetch = fetch,
  ) {}

  protected async generate(request: GeminiTextRequest): Promise<string> {
    if (!this.config.apiKey.trim()) throw new Error("Gemini is not configured");
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      { text: request.prompt },
    ];
    if (request.image) {
      parts.push({ inlineData: { mimeType: request.image.mimeType, data: request.image.data.toString("base64") } });
    }
    let response: Response;
    try {
      response = await this.http(`${this.config.apiUrl}/models/${encodeURIComponent(this.config.model)}:generateContent`, {
        method: "POST",
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.config.apiKey },
        body: JSON.stringify({
          ...(request.systemPrompt ? { systemInstruction: { parts: [{ text: request.systemPrompt }] } } : {}),
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: this.config.temperature,
            maxOutputTokens: this.config.maxTokens,
            ...(request.responseMimeType ? { responseMimeType: request.responseMimeType } : {}),
          },
        }),
      });
    } catch (error) {
      throw new Error(`Gemini request failed: ${error instanceof Error ? error.message : "network error"}`);
    }
    let payload: GeminiResponse;
    try {
      payload = (await response.json()) as GeminiResponse;
    } catch {
      throw new Error(`Gemini returned an invalid HTTP ${response.status} response`);
    }
    if (!response.ok) {
      const detail = payload.error?.message?.trim();
      throw new Error(`Gemini request failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
    }
    const content = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
    if (!content) throw new Error("Gemini response was empty");
    return content;
  }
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

export class GeminiReceiptReader extends GeminiTextClient implements ReceiptReader {
  async read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>> {
    const active = fields.filter((field) => field.active);
    const requested = active.map((field) => ({
      key: field.key, label: field.label, type: field.type, hint: field.ocrHint, choices: field.choices,
    }));
    const exactKeys = Object.fromEntries(active.map((field) => [field.key, null]));
    const instruction = `${this.config.basePrompt}\nMap all visible handwritten values to every matching configured field below. Return only one flat JSON object using these exact keys: ${JSON.stringify(exactKeys)}. Preserve handwritten text in its original script. Use a number for number fields. Use null or omit a key only when its value is genuinely unreadable.\nConfigured field instructions: ${JSON.stringify(requested)}`;
    let content: string;
    try {
      content = await this.generate({
        prompt: instruction,
        image: { data: image, mimeType },
        responseMimeType: "application/json",
      });
    } catch (error) {
      throw new ReceiptReaderUnavailableError(`Gemini OCR unavailable: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    const values = parseObject(content);
    const result: Partial<Record<string, ReceiptFieldValue>> = {};
    for (const field of active) {
      const value = rawFieldValue(values, field);
      if (typeof value !== "string" && typeof value !== "number") continue;
      const normalized = normalizeFieldValue(field, String(value), true);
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
