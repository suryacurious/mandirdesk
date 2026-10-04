import QRCode from "qrcode";
import type { QrGenerator } from "../types/integrations";

/** Creates the Telegram deep-link QR attached to a confirmed receipt. */
export class TelegramQrGenerator implements QrGenerator {
  constructor(private readonly botUsername: string) {}
  create(payload: string): Promise<Buffer> {
    return QRCode.toBuffer(`https://t.me/${this.botUsername}?start=${payload}`, { type: "png", width: 320, margin: 2 });
  }
}

const IDENTIFIER = /^[A-Za-z0-9_-]{6,20}$/;

export function receiptPayload(templeId: string, receiptCode: string): string {
  return `r2_${Buffer.from(JSON.stringify([templeId, receiptCode])).toString("base64url")}`;
}

export function parseReceiptPayload(payload: string): { templeId: string; receiptCode: string } | undefined {
  if (payload.startsWith("r2_")) {
    try {
      const decoded: unknown = JSON.parse(Buffer.from(payload.slice(3), "base64url").toString("utf8"));
      if (!Array.isArray(decoded) || decoded.length !== 2) return undefined;
      const [templeId, receiptCode] = decoded;
      if (typeof templeId !== "string" || typeof receiptCode !== "string") return undefined;
      return IDENTIFIER.test(templeId) && IDENTIFIER.test(receiptCode) ? { templeId, receiptCode } : undefined;
    } catch {
      return undefined;
    }
  }

  // Version 1 IDs are generated from nine random bytes and are always twelve
  // base64url characters. Fixed widths remove the ambiguity caused by `_`
  // being valid both inside an ID and as the old separator.
  const legacy = /^r1_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{12})$/.exec(payload);
  return legacy?.[1] && legacy[2] ? { templeId: legacy[1], receiptCode: legacy[2] } : undefined;
}
