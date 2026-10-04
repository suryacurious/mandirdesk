# Coding principles

This document defines where code belongs and which dependencies are legal. It is a maintenance contract: new code should make the route from an incoming request to a product operation obvious without requiring knowledge of the entire repository.

## Dependency direction

The business core does not know how it is delivered or persisted:

```text
api -> http ----\
                 -> features -> types
Telegram -------/       ^
                        |
platform ---------------+

app.ts constructs and connects all implementations
```

The arrow means “may call or implement.” It does not mean every layer imports every layer on its right.

### `api`: deployment entrypoints

Files under `api` exist only because Vercel needs one module per endpoint. They load configuration/application state and delegate to `src/http`. They do not contain response copy, feature decisions, database queries, or integration setup.

### `http`: transport translation

HTTP handlers parse and validate HTTP input, call an application operation, and produce the existing status, headers, and body. They may use the shared application graph. They do not issue MongoDB queries or embed Google/Telegram provider mechanics.

### `telegram`: interaction layer

Telegram owns everything a Telegram user sees or does:

- command and callback routing;
- middleware and its explicit order;
- guided conversations and ForceReply matching;
- buttons, callback payloads, calendars, and keyboard cleanup;
- message rendering and Telegram HTML fallback;
- Telegram service events such as a supergroup upgrade.

Telegram code converts updates into ordinary arguments for a feature operation and converts the result back into messages. It does not implement receipt, registration, settings, status, or query persistence rules.

### `features`: business operations

Features are named after product workflows: registration, receipts, settings, status, and query. They enforce invariants and coordinate narrow capabilities. They accept and return domain values rather than grammY contexts, HTTP objects, Mongo documents, or provider responses.

Feature code may import:

- domain types and schema helpers from `src/types`;
- narrow capability/storage interfaces from `src/types`;
- a directly related feature helper when the relationship is clear.

Feature code must not import grammY, MongoDB, Google APIs, AI SDKs, `fetch`, HTTP response types, or a concrete `src/platform` implementation. `tests/architecture/layout.test.ts` enforces this boundary.

### `platform`: implementation details

Platform adapters implement capabilities using MongoDB and external providers. Examples include `GoogleLedger`, `GoogleOAuth`, Mongo repositories, AI readers/answerers, Telegram file download, and QR generation.

Platform code may know provider request shapes and failure semantics. It must return domain values or contract results, so provider-specific data does not leak into features. Platform code does not decide which Telegram message or button to show.

### `types`: domain and contracts

`src/types` contains stable domain shapes plus small interfaces that describe what a consumer needs. A contract is named for a real capability:

```ts
interface Ledger {
  appendReceiptIfAbsent(temple: Temple, receipt: Receipt): Promise<void>;
}

interface GoogleAuthorization {
  exchange(code: string, signedState: string): Promise<GoogleAuthorizationResult>;
}
```

Do not create generic `contracts.ts`, `manager.ts`, `utils.ts`, or a large `contracts/` folder. Those names hide intent. Keep storage capabilities in `types/storage.ts`, integration capabilities in `types/integrations.ts`, and product data in the relevant named type file. If an interface is used by only one feature and is small, keeping it next to that feature is also acceptable.

### `app.ts`: composition root

`src/app.ts` is the one place allowed to know concrete implementations across layers. It creates repositories and provider adapters, creates feature operations with their direct dependencies, and exposes one `AppDependencies` graph shared by HTTP and Telegram.

`AppDependencies` is wiring, not a service locator for feature code. A feature constructor receives only the capabilities it actually uses.

The only process singleton is the MongoDB connection manager. `MongoDatabase.shared()` reads URI and database name from central configuration and owns one lazy, concurrent-safe pool per warm process. It must not accept or retain group, temple, repository, or collection state. Repositories and the application graph remain ordinary constructed objects. Never close the shared pool at the end of an HTTP request; separate live/manual processes may close it when they terminate.

## File placement test

When adding code, ask these questions in order:

1. Is it a product invariant or operation independent of Telegram/HTTP/provider details? Put it in `features`.
2. Is it Telegram input, output, state, or event handling? Put it in `telegram`.
3. Is it HTTP translation? Put it in `http`.
4. Does it call a database or provider SDK/API? Put it in `platform`.
5. Is it a domain shape or a narrow capability boundary? Put it in `types` or beside its sole feature consumer.
6. Does it only connect implementations? Put it in `app.ts`.

If one file answers more than one of these questions, split it at that boundary. Do not split a readable file merely to satisfy a pattern.

## Naming and maintainability

- Prefer product terms such as `ReceiptConfirmation`, `GoogleOAuth`, or `SupergroupUpgradeStore` over architectural filler such as `Manager` or `Service`.
- Use classes for injected or stateful behavior. Use functions for stateless parsing, validation, formatting, and callback construction.
- Keep normal files around 100–250 lines when practical, but readability wins over an arbitrary line limit.
- Avoid broad dependency bags inside features. Constructor parameters should say exactly what the operation needs.
- Use extensionless TypeScript imports. The compiler emits CommonJS with Node resolution so the same imports work in Vercel's Node runtime, not only through the local `tsx` loader.
- Preserve compatibility contracts: command names, callback payloads, conversation names/keys, middleware order, HTTP behavior, Mongo shapes, Google write order, and AI prompts.
- Delete obsolete re-exports, setup scripts, temporary migrations, dead environment variables, and empty folders after all callers move.

## Testing contract

Tests mirror `src` so the failing path is easy to locate. Feature tests prove business rules with in-memory repositories. Telegram wiring tests drive the real bot pipeline through the test-only simulator. Platform tests inject HTTP/provider fakes.

No automated test may access MongoDB or an external service. The test bootstrap blocks global HTTP and socket access, and `npm test` never runs anything under `verification/live`. See [Testing and architecture](testing.md) for the complete rules and coverage map.
