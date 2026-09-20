import type { AppConfig } from "../types/config.js";
import type { ReceiptReader } from "../services/contracts.js";
import type { ReceiptFieldDefinition, ReceiptFieldValue } from "../types/receipt.js";

interface OpenRouterResponse { choices?: Array<{ message?: { content?: string } }> }

export class OpenRouterReceiptReader implements ReceiptReader {
  constructor(private readonly config: AppConfig["openRouter"]) {}

  async read(image: Buffer, mimeType: string, fields: ReceiptFieldDefinition[]): Promise<Partial<Record<string, ReceiptFieldValue>>> {
    try {
      const requested = fields.filter((field) => field.active).map((field) => ({
        key: field.key, type: field.type, hint: field.ocrHint, choices: field.choices,
      }));
      const response = await fetch(this.config.apiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": this.config.referer,
          "X-Title": this.config.appTitle,
        },
        body: JSON.stringify({
          model: this.config.model,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: [
            { type: "text", text: `${this.config.basePrompt}\nFields: ${JSON.stringify(requested)}` },
            { type: "image_url", image_url: { url: `data:${mimeType};base64,${image.toString("base64")}` } },
          ] }],
        }),
      });
      if (!response.ok) return {};
      const payload = (await response.json()) as OpenRouterResponse;
      const content = payload.choices?.[0]?.message?.content;
      if (!content) return {};
      const parsed = JSON.parse(content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim()) as Record<string, unknown>;
      const result: Partial<Record<string, ReceiptFieldValue>> = {};
      for (const field of fields) {
        const value = parsed[field.key];
        if (typeof value === "string" || typeof value === "number") result[field.key] = value;
      }
      return result;
    } catch {
      return {};
    }
  }
}
