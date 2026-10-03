import type { ServerResponse } from "node:http";

const styles = `
  :root { color-scheme: light; --cream:#fff9eb; --ink:#173638; --muted:#5f7473; --teal:#075c61; --line:rgba(7,92,97,.16); }
  * { box-sizing:border-box; }
  body { margin:0; color:var(--ink); background:var(--cream); font:16px/1.7 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
  main { width:min(48rem,100%); margin:0 auto; padding:clamp(2rem,6vw,5rem) 1.25rem; }
  nav { margin-bottom:2.5rem; }
  nav a, footer a { color:var(--teal); font-weight:700; }
  h1,h2 { color:#063f43; line-height:1.2; }
  h1 { margin:0 0 .5rem; font:700 clamp(2.4rem,7vw,4rem)/1.05 Georgia,"Times New Roman",serif; letter-spacing:-.04em; }
  h2 { margin-top:2.2rem; font-size:1.25rem; }
  p,li { color:var(--muted); }
  .updated { margin-top:0; font-size:.9rem; }
  footer { margin-top:3rem; padding-top:1.25rem; border-top:1px solid var(--line); display:flex; gap:1rem; flex-wrap:wrap; }
`;

function document(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#f59e0b">
    <meta name="robots" content="index,follow">
    <title>${title} — MandirDesk</title>
    <link rel="icon" type="image/png" href="/mandirdesk-logo.png">
    <style>${styles}</style>
  </head>
  <body>
    <main>
      <nav><a href="/">← MandirDesk</a></nav>
      ${body}
      <footer><a href="/privacy-policy">Privacy Policy</a><a href="/terms">Terms of Service</a></footer>
    </main>
  </body>
</html>`;
}

export const privacyPolicyPage = document("Privacy Policy", `
  <h1>Privacy Policy</h1>
  <p class="updated">Effective October 3, 2026</p>
  <p>MandirDesk is a Telegram bot that helps temple groups record receipts, maintain a Google Sheets ledger, and deliver receipt details through QR links.</p>

  <h2>Information we process</h2>
  <p>We process Telegram group and user identifiers, names supplied with receipt entries, temple configuration, receipt photos and entered receipt data, the administrator email configured for a group, and identifiers for the group’s Google Drive folder and spreadsheet.</p>

  <h2>Google user data</h2>
  <p>When a group administrator connects Google, MandirDesk requests permission to create and update the group’s MandirDesk folder and Google Sheets ledger. The Google email is used only to verify that the connected account matches the administrator email configured for that group. Google OAuth credentials are used only to provide these ledger features and are not sold, used for advertising, or shared with unrelated third parties.</p>
  <p>MandirDesk’s use and transfer of information received from Google APIs complies with the Google API Services User Data Policy, including its Limited Use requirements.</p>

  <h2>How information is used</h2>
  <p>Information is used to operate receipt entry, OCR, ledger storage, totals, ledger questions, group settings, and private receipt delivery. Receipt photos may be sent to configured AI providers when the photo-reading feature is used.</p>
  <p><strong>When a user uses the <code>/query</code> feature, MandirDesk sends the Google Sheet ledger information and the user’s question to a configured AI provider so it can produce the requested answer.</strong> Sheet information is not sent to an AI provider for ordinary receipt entry, totals, settings, or receipt delivery.</p>

  <h2>Storage and security</h2>
  <p>Application records are stored in the service database. Google OAuth refresh tokens are stored in a separate database collection as authenticated AES-256-GCM ciphertext; the encryption key is kept separately in the hosting provider’s protected environment settings. MandirDesk applies access controls intended to keep each Telegram group’s configuration and Google authorization isolated from other groups.</p>

  <h2>Retention and deletion</h2>
  <p>Information is retained while a group uses MandirDesk or as needed to operate and protect the service. A group administrator may request deletion of MandirDesk-held group data and revocation of its stored Google authorization. Files already created in the administrator’s Google Drive remain under that Google account’s control.</p>

  <h2>Service providers</h2>
  <p>MandirDesk relies on Telegram, Google, database and hosting providers, and configured AI providers to operate. Those providers process data under their own terms and privacy policies.</p>

  <h2>Changes</h2>
  <p>We may update this policy as the service changes. The effective date above will be updated when material changes are published.</p>
`);

export const termsPage = document("Terms of Service", `
  <h1>Terms of Service</h1>
  <p class="updated">Effective October 3, 2026</p>
  <p>These terms govern use of MandirDesk. By registering or using the bot, you agree to these terms on behalf of yourself and, where applicable, the temple group you administer.</p>

  <h2>Permitted use</h2>
  <p>You may use MandirDesk to record legitimate temple receipt information, maintain a related Google Sheets ledger, review totals, and provide receipt details. You must have authority to submit the information, connect the Google account, and use MandirDesk in the relevant Telegram group.</p>

  <h2>Your responsibilities</h2>
  <p>You are responsible for the accuracy and legality of submitted information, safeguarding access to your Telegram and Google accounts, reviewing OCR and AI-generated results before relying on them, and maintaining any records required by law or your organization.</p>

  <h2>Restrictions</h2>
  <p>You must not misuse the service, attempt unauthorized access, interfere with its operation, upload unlawful or harmful content, or use it to violate another person’s rights or an applicable platform’s terms.</p>

  <h2>Third-party services</h2>
  <p>MandirDesk depends on services including Telegram, Google, hosting, database, and AI providers. Your use of those services may also be governed by their terms. MandirDesk is not responsible for third-party outages, policy changes, or account restrictions.</p>

  <h2>Availability and changes</h2>
  <p>The service is provided on an “as is” and “as available” basis. Features may change, be suspended, or be discontinued. We do not guarantee uninterrupted operation or that OCR, AI responses, totals, or receipt records will be error-free.</p>

  <h2>Limitation of liability</h2>
  <p>To the maximum extent permitted by law, MandirDesk and its operators are not liable for indirect, incidental, special, consequential, or lost-profit damages arising from use of the service. You remain responsible for independently verifying financial and administrative records.</p>

  <h2>Termination</h2>
  <p>You may stop using MandirDesk at any time. Access may be restricted or terminated for misuse, security risk, legal requirements, or platform-policy violations.</p>

  <h2>Changes to these terms</h2>
  <p>We may update these terms as the service changes. Continued use after updated terms are published constitutes acceptance of the revised terms.</p>
`);

export function sendHtml(response: ServerResponse, page: string): void {
  response.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  response.end(page);
}
