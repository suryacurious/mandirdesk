import { google } from "googleapis";
import type { AppConfig } from "../types/config.js";
import { createGoogleAuth, type GoogleRefreshTokenStore } from "./google-auth.js";

export class GoogleAccessChecker {
  constructor(
    private readonly config: AppConfig["google"],
    private readonly refreshTokens?: GoogleRefreshTokenStore,
  ) {}

  async verify(): Promise<void> {
    const auth = createGoogleAuth(this.config, this.refreshTokens);
    await auth.ready();
    const drive = google.drive({ version: "v3", auth: auth.client });

    await auth.client.getAccessToken();
    const folder = await drive.files.get({
      fileId: this.config.driveFolderId,
      fields: "id,mimeType,capabilities(canAddChildren)",
    });
    if (folder.data.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("GOOGLE_DRIVE_FOLDER_ID does not identify a Google Drive folder");
    }
    if (folder.data.capabilities?.canAddChildren === false) {
      throw new Error("The authorized Google account cannot create files in GOOGLE_DRIVE_FOLDER_ID");
    }

    let temporaryFileId: string | undefined;
    try {
      const created = await drive.files.create({
        requestBody: {
          name: `MandirDesk access check ${new Date().toISOString()}`,
          mimeType: "application/vnd.google-apps.spreadsheet",
          parents: [this.config.driveFolderId],
        },
        fields: "id",
      });
      temporaryFileId = created.data.id ?? undefined;
      if (!temporaryFileId) throw new Error("Google Drive did not return the temporary spreadsheet ID");
    } finally {
      if (temporaryFileId) await drive.files.delete({ fileId: temporaryFileId });
    }
  }
}
