import type { IncomingMessage, ServerResponse } from "node:http";
import { privacyPolicyPage, sendHtml } from "../src/http/public-pages";

export default function handler(_request: IncomingMessage, response: ServerResponse): void {
  sendHtml(response, privacyPolicyPage);
}
