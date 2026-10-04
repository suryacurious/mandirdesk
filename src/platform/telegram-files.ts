import type { TelegramFileDownloader } from "../types/integrations";

export class TelegramFileClient implements TelegramFileDownloader {
  constructor(private readonly botToken: string, private readonly http: typeof fetch = fetch) {}

  async download(filePath: string): Promise<Buffer | undefined> {
    const response = await this.http(`https://api.telegram.org/file/bot${this.botToken}/${filePath}`);
    return response.ok ? Buffer.from(await response.arrayBuffer()) : undefined;
  }
}
