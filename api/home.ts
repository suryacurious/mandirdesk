import type { IncomingMessage, ServerResponse } from "node:http";
import { readConfig } from "../src/load-config.js";

const config = readConfig();

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const botUsername = config.telegram.botUsername.replace(/^@/, "");
const botUrl = `https://t.me/${encodeURIComponent(botUsername)}`;
const botLabel = escapeHtml(`@${botUsername}`);

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#f59e0b">
    <meta name="description" content="Record temple receipts together in Telegram, keep a clear Google Sheets ledger, and deliver every receipt privately by QR.">
    <meta property="og:title" content="MandirDesk — Temple receipts on Telegram">
    <meta property="og:description" content="A simple workspace for temple groups to record, organize, and deliver receipts.">
    <meta property="og:type" content="website">
    <title>MandirDesk — Temple receipts on Telegram</title>
    <link rel="icon" type="image/png" href="/mandirdesk-logo.png">
    <style>
      :root {
        color-scheme: light;
        --saffron: #f59e0b;
        --saffron-dark: #c96d08;
        --teal: #075c61;
        --teal-deep: #063f43;
        --cream: #fff9eb;
        --ink: #173638;
        --muted: #5f7473;
      }
      * { box-sizing: border-box; }
      body {
        min-height: 100vh;
        margin: 0;
        display: grid;
        place-items: center;
        overflow-x: hidden;
        color: var(--ink);
        background:
          radial-gradient(circle at 15% 15%, rgba(245, 158, 11, .18), transparent 30rem),
          radial-gradient(circle at 85% 85%, rgba(7, 92, 97, .12), transparent 28rem),
          var(--cream);
        font: 16px/1.6 Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      main {
        width: min(70rem, 100%);
        min-height: 100svh;
        padding: clamp(1rem, 3vh, 2rem) clamp(1.25rem, 5vw, 4rem);
        display: grid;
        grid-template-columns: minmax(15rem, .82fr) minmax(20rem, 1.18fr);
        align-items: center;
        gap: clamp(1.5rem, 6vw, 5rem);
      }
      .mark {
        position: relative;
        display: grid;
        place-items: center;
        aspect-ratio: 1;
        max-height: min(68svh, 34rem);
        border-radius: 2.5rem;
        background: rgba(255, 255, 255, .62);
        border: 1px solid rgba(7, 92, 97, .1);
        box-shadow: 0 2rem 5rem rgba(90, 58, 8, .12);
        backdrop-filter: blur(12px);
      }
      .mark::after {
        content: "";
        position: absolute;
        inset: 8%;
        z-index: -1;
        border-radius: 50%;
        background: rgba(245, 158, 11, .18);
        filter: blur(2rem);
      }
      .mark img { width: 88%; height: 88%; object-fit: contain; }
      .eyebrow {
        margin: 0 0 1rem;
        color: var(--saffron-dark);
        font-size: .78rem;
        font-weight: 800;
        letter-spacing: .15em;
        text-transform: uppercase;
      }
      h1 {
        max-width: 12ch;
        margin: 0;
        font-family: Georgia, "Times New Roman", serif;
        font-size: clamp(3rem, 7vw, 5.8rem);
        font-weight: 700;
        line-height: .98;
        letter-spacing: -.055em;
        color: var(--teal-deep);
      }
      .lead {
        max-width: 38rem;
        margin: clamp(.8rem, 2vh, 1.4rem) 0 0;
        color: var(--muted);
        font-size: clamp(1.05rem, 2vw, 1.3rem);
      }
      .features {
        display: flex;
        flex-wrap: wrap;
        gap: .65rem;
        margin: clamp(.8rem, 2vh, 1.4rem) 0 clamp(1rem, 2.5vh, 1.7rem);
        padding: 0;
        list-style: none;
      }
      .features li {
        padding: .46rem .78rem;
        border: 1px solid rgba(7, 92, 97, .16);
        border-radius: 999px;
        color: var(--teal);
        background: rgba(255, 255, 255, .55);
        font-size: .88rem;
        font-weight: 700;
      }
      .telegram {
        display: inline-flex;
        align-items: center;
        gap: .75rem;
        padding: .9rem 1.15rem .9rem 1.3rem;
        border-radius: 1rem;
        color: white;
        background: var(--teal);
        box-shadow: 0 .8rem 2rem rgba(7, 92, 97, .22);
        font-weight: 800;
        text-decoration: none;
        transition: transform .18s ease, background .18s ease, box-shadow .18s ease;
      }
      .telegram:hover {
        transform: translateY(-2px);
        background: var(--teal-deep);
        box-shadow: 0 1rem 2.4rem rgba(7, 92, 97, .27);
      }
      .telegram:focus-visible { outline: 3px solid var(--saffron); outline-offset: 4px; }
      .telegram svg { width: 1.2rem; height: 1.2rem; fill: currentColor; }
      .handle { margin: .9rem 0 0; color: var(--muted); font-size: .84rem; }
      footer { margin-top: clamp(.65rem, 1.5vh, 1rem); display: flex; gap: 1rem; flex-wrap: wrap; }
      footer a { color: var(--teal); font-size: .82rem; font-weight: 700; }
      @media (max-width: 760px) {
        main {
          min-height: 100svh;
          grid-template-columns: 1fr;
          grid-template-rows: auto auto;
          align-content: center;
          gap: clamp(.65rem, 2vh, 1rem);
          padding-top: max(.65rem, env(safe-area-inset-top));
          padding-bottom: max(.65rem, env(safe-area-inset-bottom));
          text-align: center;
        }
        .mark { width: min(12.5rem, 46vw, 24svh); margin: 0 auto; border-radius: 1.4rem; }
        .eyebrow { margin-bottom: .35rem; }
        h1 { font-size: clamp(2rem, 9vw, 3rem); }
        .lead { margin-top: .65rem; font-size: clamp(.92rem, 3.8vw, 1.05rem); line-height: 1.45; }
        .features { margin: .65rem 0 .8rem; gap: .4rem; }
        .features li { padding: .3rem .58rem; font-size: .76rem; }
        .telegram { padding: .7rem .9rem .7rem 1rem; }
        .handle { margin-top: .45rem; }
        footer { margin-top: .5rem; justify-content: center; }
        h1, .lead { margin-left: auto; margin-right: auto; }
        .features { justify-content: center; }
      }
      @media (max-height: 650px) {
        .mark { width: min(9rem, 32vw, 19svh); }
        .lead { font-size: .9rem; }
        .features { margin: .45rem 0 .55rem; }
        .handle { display: none; }
      }
      @media (prefers-reduced-motion: reduce) { .telegram { transition: none; } }
    </style>
  </head>
  <body>
    <main>
      <div class="mark"><img src="/mandirdesk-logo.png" alt="MandirDesk temple and receipt logo"></div>
      <section>
        <p class="eyebrow">Built for temple teams</p>
        <h1>Temple receipts, handled together.</h1>
        <p class="lead">Record receipts inside your Telegram group, keep an organized Google Sheets ledger, and deliver each receipt privately through a QR code.</p>
        <ul class="features" aria-label="Features">
          <li>Guided entry</li>
          <li>Photo OCR</li>
          <li>QR delivery</li>
        </ul>
        <a class="telegram" href="${botUrl}" target="_blank" rel="noreferrer">
          Open MandirDesk on Telegram
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.7 3.3a1 1 0 0 0-1-.17L2.8 10.04a1 1 0 0 0 .08 1.9l4.38 1.36 1.7 5.27a1 1 0 0 0 1.7.36l2.4-2.67 4.6 3.38a1 1 0 0 0 1.56-.6L22 4.25a1 1 0 0 0-.3-.95ZM9.65 13.7l-.43 2.85-.88-2.72 7.94-5.12-6.63 4.99Z"/></svg>
        </a>
        <p class="handle">Continue with ${botLabel}</p>
        <footer><a href="/privacy-policy">Privacy Policy</a><a href="/terms">Terms of Service</a></footer>
      </section>
    </main>
  </body>
</html>`;

export default function handler(_request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "public, max-age=300, stale-while-revalidate=3600",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(page);
}
