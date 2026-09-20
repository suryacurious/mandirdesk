import QRCode from "qrcode";
import type { QrGenerator } from "../services/contracts.js";

export class TelegramQrGenerator implements QrGenerator {
  constructor(private readonly botUsername: string) {}
  create(payload: string): Promise<Buffer> {
    return QRCode.toBuffer(`https://t.me/${this.botUsername}?start=${payload}`, { type: "png", width: 320, margin: 2 });
  }
}

export function receiptPayload(templeId: string, receiptCode: string): string { return `r1_${templeId}_${receiptCode}`; }
export function parseReceiptPayload(payload: string): { templeId: string; receiptCode: string } | undefined {
  const match = /^r1_([A-Za-z0-9_-]{6,20})_([A-Za-z0-9_-]{6,20})$/.exec(payload);
  return match?.[1] && match[2] ? { templeId: match[1], receiptCode: match[2] } : undefined;
}
