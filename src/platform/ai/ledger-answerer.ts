import type { AppConfig } from "../../types/config";
import type { LedgerAnswerer } from "../../types/integrations";
import type { LedgerSnapshot } from "../../types/receipt";
import { GeminiTextClient } from "./gemini";

interface OpenRouterResponse { choices?: Array<{ message?: { content?: string } }> }

export class OpenRouterLedgerAnswerer implements LedgerAnswerer {
  constructor(
    private readonly config: AppConfig["openRouter"],
    private readonly http: typeof fetch = fetch,
  ) {}

  async answer(question: string, snapshot: LedgerSnapshot): Promise<string> {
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
        model: this.config.ledgerQueryModel,
        temperature: 0,
        max_tokens: this.config.maxTokens,
        reasoning: { enabled: this.config.reasoningEnabled },
        messages: [
          { role: "system", content: this.config.queryPrompt },
          {
            role: "user",
            content: `Question:\n${question}\n\nReceipt ledger rows (first row contains column headers):\n${JSON.stringify(snapshot.rows)}`,
          },
        ],
      }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Ledger query failed with HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
    }
    const payload = (await response.json()) as OpenRouterResponse;
    const answer = payload.choices?.[0]?.message?.content?.trim();
    if (!answer) throw new Error("Ledger query returned an empty response");
    return answer;
  }
}

export class GeminiLedgerAnswerer extends GeminiTextClient implements LedgerAnswerer {
  constructor(
    config: AppConfig["gemini"],
    private readonly queryPrompt: string,
    http: typeof fetch = fetch,
  ) { super(config, http); }

  async answer(question: string, snapshot: LedgerSnapshot): Promise<string> {
    return this.generate({
      systemPrompt: this.queryPrompt,
      prompt: `Question:\n${question}\n\nReceipt ledger rows (first row contains column headers):\n${JSON.stringify(snapshot.rows)}`,
    });
  }
}

export class FallbackLedgerAnswerer implements LedgerAnswerer {
  constructor(private readonly primary: LedgerAnswerer, private readonly fallback: LedgerAnswerer) {}

  async answer(question: string, snapshot: LedgerSnapshot): Promise<string> {
    try {
      return await this.primary.answer(question, snapshot);
    } catch (error) {
      console.error("Primary ledger query unavailable; using fallback", error instanceof Error ? error.message : "unknown error");
      return this.fallback.answer(question, snapshot);
    }
  }
}
