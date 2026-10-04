# Testing and architecture

This is the canonical guide for the refactored layout and its test boundaries. The goal is simple: a junior developer should be able to locate behavior quickly, change it safely, and prove both the business rule and the Telegram wiring without touching a real service.

## Runtime layout

The application is split by responsibility:

- `src/features` contains registration, receipt, settings, status, and query operations. Feature code does not import grammY, MongoDB, HTTP response types, or provider SDKs.
- `src/telegram` contains the bot pipeline, middleware, routes, events, messages, keyboards, callback payloads, and guided flows.
- `src/http` contains thin webhook, OAuth callback, health, and public-page endpoints.
- `src/platform` contains MongoDB, Google, AI, QR, clock, identifier, and Telegram-file implementations.
- `src/dependencies.ts` defines the common dependency graph consumed by both HTTP and Telegram.
- `src/app.ts` creates the production implementations and connects them.

The normal trace is:

```text
Telegram route -> interaction flow/handler -> feature operation -> platform adapter
```

The fourth jump is needed only when investigating persistence or an external provider. Classes are used for injected or stateful behavior; stateless parsing and rendering remain functions. Imports are extensionless TypeScript imports and emitted using CommonJS/Node resolution so production Node can load them directly.

## Telegram interaction ownership

All Telegram mechanics live in `src/telegram`: conversation names and checkpoints, ForceReply matching, calendars, choices, buttons, callback parsing, keyboard cleanup, Telegram-safe HTML, and fallback output. Features receive ordinary values and return ordinary results.

`src/telegram/pipeline.ts` is the readable source of middleware order. Persistent conversation names and callback payloads are compatibility contracts and have characterization tests.

A “supergroup upgrade” is Telegram converting a basic group into a supergroup and assigning a new chat ID. The Telegram event handler is `src/telegram/events/supergroup-upgrade.ts`; MongoDB performs the atomic chat-ID updates. The update includes the temple, drafts, receipts, registration reservation, and conversation keys. There is no generic group-migration service.

The bot runs as a normal group member with privacy mode enabled. It receives bot commands, callbacks, replies to its ForceReply prompts, and the group-upgrade service message needed by MandirDesk. It does not need administrator status. Human administrator checks still protect registration, Google connection, settings, and permitted draft administration.

## Test layout

The test tree mirrors the source tree:

```text
tests/
  architecture/
  features/
    query/
    receipts/
    registration/
    settings/
    status/
  http/
  platform/
    ai/
    google/
    mongo/
  telegram/
  types/
  support/
```

Feature tests prove business rules directly with in-memory repositories. Platform tests prove request construction, parsing, encryption, and persistence behavior through injected fakes. Telegram characterization tests protect payloads, names, access decisions, presentation, and middleware order. Telegram wiring tests use the simulator to send realistic updates through the actual grammY bot and pipeline.

## Zero external access in automated tests

`npm test` must never access MongoDB, Telegram, Google, Gemini, OpenRouter, a deployed application, or any other network service.

The test bootstrap in `tests/support/test-environment.ts` rejects global `fetch` calls and socket connections. Tests that exercise an HTTP adapter inject a local mock `fetch` implementation. MongoDB repositories are replaced by repositories from `tests/support/fakes.ts`. Telegram Bot API calls are intercepted by the simulator transformer. Telegram file downloads, OCR, ledger answers, Google tokens and connection, Sheets operations, QR generation, clocks, and identifiers are all injected fakes.

This is defense in depth: dependency injection makes tests deterministic, and the network guard catches any adapter that was accidentally left real.

## Telegram simulator

`tests/support/telegram-simulator.ts` is test-only. It constructs the real bot with the real middleware, conversation registry, command routes, callback routes, and event routes. It feeds group messages, ForceReply answers, photos, callbacks, private deep links, and supergroup-upgrade updates into `bot.handleUpdate` and records outbound Bot API actions.

`tests/telegram/wiring.test.ts` covers every named guided flow:

- registration;
- receipt details;
- receipt photo and mocked file/OCR handling;
- direct and conversational ledger query;
- draft completion;
- receipt field editing;
- settings field creation;
- settings field editing.

The same wiring suite also covers help and access middleware, signed amount entry, status callbacks, confirmation, QR retry, private receipt delivery, Google disconnect/reconnect, and supergroup upgrade handling. Assertions inspect user-visible replies, callback payloads, sent photos, and resulting in-memory state.

The simulator is not production code and has no runtime consumer. It was moved under `tests/support` to make that boundary explicit.

## Live and manual verification

Anything that intentionally calls a real provider lives outside `tests`:

- `verification/live` contains opt-in provider and deployment checks;
- `verification/manual` contains local manual tools such as webhook smoke and sample OCR.

These commands require explicit invocation and suitable local credentials. They are not imported by or included in `npm test`.

## Commands

Run the safe local checks with:

```bash
npm run typecheck
npm test
npm run smoke:webhook
npm run smoke:runtime
```

Run `npm run verify:live` only when a real integration check is intended. Never move a live check into the automated test command.

`smoke:runtime` emits the actual `api/*` entrypoints and requires every compiled handler. This catches module-resolution differences that `tsx` and `tsc --noEmit` can hide.

## Other transition decisions

- Production in-memory repositories were removed; in-memory storage exists only in test support.
- Dead one-time setup scripts and empty migration folders were removed after their callers moved.
- Google authentication is per-group user OAuth. There is no service-account mode or global refresh-token environment variable.
- `GOOGLE_REDIRECT_URI` is read from configuration when present; otherwise the application derives `/api/google-oauth` from `APP_BASE_URL`.
- Number validation accepts positive, zero, and negative values. Status tests prove positive income plus signed negative expenses equals the net total, and the Telegram simulator proves a negative value traverses the real guided flow.
- Google access verification targets the configured Sheet. Tests prove a definitive missing-Sheet response invalidates its token, transient provider failures retain it, reconnect backfills a legacy Sheet's parent folder ID, and reconnect creates and persists a replacement ledger after a 404. Vault tests separately prove every token write/delete refreshes command state. Test and playground integrations remain in-memory mocks and never call Google or MongoDB.
- MongoDB is the only process singleton. It lazily reads URI/database name from central config and shares one concurrent-safe connection promise per warm process. Repositories, feature operations, Telegram objects, OAuth clients, and group state are not singletons.
- Existing commands, callback payloads, messages, conversation names, storage keys, HTTP paths, MongoDB document shapes, Google write order, AI prompts, and configuration keys retained by the OAuth design remain compatibility contracts.
- If a future requirement contradicts one of these decisions, stop and resolve the contradiction explicitly instead of silently choosing one side.
