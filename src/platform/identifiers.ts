import { randomBytes } from "node:crypto";
import type { Identifier } from "../types/integrations";

export class RandomIdentifier implements Identifier {
  short(): string {
    return randomBytes(9).toString("base64url");
  }
}
