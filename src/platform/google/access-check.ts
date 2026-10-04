import { google } from "googleapis";
import type { AppConfig } from "../../types/config";
import { createGoogleAuth } from "./authentication";

export class GoogleAccessChecker {
  constructor(private readonly config: AppConfig["google"]) {}

  async verify(refreshToken: string, driveFolderId: string): Promise<void> {
    const auth = createGoogleAuth(this.config, refreshToken);
    const drive = google.drive({ version: "v3", auth });

    await auth.getAccessToken();
    const folder = await drive.files.get({
      fileId: driveFolderId,
      fields: "id,mimeType,capabilities(canAddChildren)",
    });
    if (folder.data.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("The stored Google Drive folder ID does not identify a folder");
    }
    if (folder.data.capabilities?.canAddChildren === false) {
      throw new Error("The authorized Google account cannot create files in the stored Google Drive folder");
    }

    let temporaryFileId: string | undefined;
    try {
      const created = await drive.files.create({
        requestBody: {
          name: `MandirDesk access check ${new Date().toISOString()}`,
          mimeType: "application/vnd.google-apps.spreadsheet",
          parents: [driveFolderId],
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
