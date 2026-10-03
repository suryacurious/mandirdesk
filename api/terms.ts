import type { IncomingMessage, ServerResponse } from "node:http";
import { sendHtml, termsPage } from "../src/server/legal-pages.js";

export default function handler(_request: IncomingMessage, response: ServerResponse): void {
  sendHtml(response, termsPage);
}
