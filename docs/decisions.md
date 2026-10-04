# MandirDesk — Conversation Decision Record

This file records decisions and steering explicitly made in this MandirDesk chat. It is not an inventory inferred from the codebase. When a later decision conflicts with an earlier one, the later decision wins and the earlier one is marked superseded.

## Product model

- MandirDesk is centered on Telegram groups.
- Groups are the main communication and operational interface.
- Private chats are only for receipt QR scans or receipt links containing the temple ID and receipt code.
- Private receipt access sends the requested receipt information only.
- Do not create permanent devotee profiles or use receipt access for later unsolicited messages.
- Anyone with a valid QR/link may view that receipt.
- Private `/start` without a payload must respond with instructions that a receipt QR/link is required.
- Other private commands are ignored.
- Existing legacy/in-memory state was disposable. A clean rebuild was authorized.

## Domain language and code organization

The agreed domain names were:

- `Temple`
- `ReceiptSchema`
- `ReceiptDraft`
- `Receipt`
- `BotContext`
- `GroupContext`
- `PrivateContext`

Additional naming and organization decisions:

- Use `types`, not `models`, for the folder containing the domain shapes.
- Keep class-based abstractions for private/group contexts and other varying behavior.
- Group code by product workflow rather than by design-pattern names.
- Telegram routes and guided interactions own Telegram input/output and delegate business behavior to feature operations.
- MongoDB, Google, AI, QR, and clock implementations stay under `src/platform`.
- Use constructor injection and abstractions for infrastructure.
- Use class overrides for varying behavior such as local/test time handling so service functions stay unchanged.
- Use clear, human folder names.
- Remove empty, obsolete, and useless folders after porting.
- Reuse useful current code only where it helps; do not preserve bad structure for its own sake.

## Configuration and package management

- Use the `config` npm module.
- Do not implement an ad hoc TypeScript environment configuration system.
- Only config-loading modules should read environment variables.
- Production and test config must have the same typed shape.
- Centralize MongoDB, Google, OpenRouter/Gemini, Telegram, timezone, receipt-field, and Sheet metadata configuration.
- Keep genuine domain invariants in domain/service code rather than pretending they are deployment configuration.
- Adapters normally receive config through constructors. The Mongo connection singleton is the narrow exception: its zero-argument `shared()` factory reads only URI and database name from central config.
- Use npm, not pnpm.
- Keep one npm lockfile.
- Secrets must never be committed, printed in application logs, or embedded in source.
- Vercel secrets should be added as sensitive values where supported.
- `.env.local` must be protected from accidental reads and commits.
- Pulling Vercel variables into `.env.local` must not display their values.

## Telegram administrators

- Temple administrators are the current Telegram group administrators.
- Do not create a separate committee, MandirDesk admin database, or duplicate temple-admin concept.
- `/register` and `/settings` must verify the sender's current Telegram administrator status during execution.
- Draft actions are available to the command sender or a current Telegram group administrator.
- `/settings` must remain hidden from non-admin command menus and protected during execution.

### Bot administrator requirement

- The bot is a normal group member with privacy mode enabled; bot administrator status is not required.
- Telegram still delivers service messages, commands meant for the bot, callbacks, and replies to its ForceReply prompts. These cover MandirDesk's receipt and group-upgrade flows.
- Telegram does not deliver `chat_member` updates about other members to a non-admin bot. MandirDesk therefore refreshes role-based command state during normal user interactions instead of requiring bot administrator status.
- Protected actions always check the human sender's current Telegram administrator status during execution; menu visibility is not the security boundary.

## Command model

### Unregistered group

- Everyone sees `/help`.
- Current Telegram group administrators also see `/register`.
- `/help` must work for everyone and must not force registration.

### Registered group

- Everyone sees `/help`, `/adddetails`, `/addphoto`, and `/status`.
- Current Telegram group administrators additionally see `/settings`.

### Removed commands

- Do not expose group `/start`.
- Remove `/addquick`; it was considered gimmicky.
- Do not expose `/cancel`.
- Users discard a draft through the receipt review flow.

### Command-menu behavior

- Use Telegram group-wide `chat` command scopes for registered member commands.
- Use the group's `chat_administrators` scope for `/settings`.
- Registration must update the slash-command menu for the entire group.
- Do not rely on permanent per-user command definitions.
- Clear old per-user overrides that could hide the correct group scope.
- Role changes should update menus automatically where Telegram provides the event.
- Execution-time authorization remains mandatory even when menu visibility is correct.

## Conversation behavior

- Use grammY conversations.
- Each slash-command flow belongs to the initiating `chatId:userId`.
- Starting a new registration or receipt flow replaces that user's unfinished flow in the same group.
- Conversation state persists indefinitely until explicitly completed or replaced.
- Prompts reply to the initiating command or latest prompt.
- Answers must reply to the latest force-reply prompt.
- Ignore unrelated group text and bare photos.
- Clear completed/replaced checkpoints explicitly.
- The guided missing-field flow and `/adddetails` must share the same field-collection logic.
- Do not insert a generic “Choose a field to edit” screen while completing missing information.
- Each missing field should be asked directly in guided order.
- Optional fields provide an explicit Skip button; do not silently skip them.
- Payment Mode is selected with Cash and UPI buttons.
- Date fields use a date selector.

## Receipt schema and configured fields

- Store a versioned receipt schema per temple.
- Each field has:
  - immutable key
  - label
  - data type
  - required/skippable state
  - active state
  - OCR hint
  - choice values where applicable
  - display/prompt order
  - stable Sheet column
- Field types and stable Sheet columns do not change after creation.
- Reordering changes prompts and receipt display without moving historical Sheet data.
- Every draft snapshots its schema version.
- `/settings` is an admin-only guided editor for adding, renaming, requiring, deactivating, reactivating, and reordering fields.
- Field behavior should be driven from `receiptFields` JSON/config so future fields are easy to add.
- OCR should map values to configured fields rather than throwing when fields are missing.
- New configured fields must create stable Sheet columns.
- Add `Duration` and `Reason`, based on receipt 77.
- Add an `Added By` Sheet column containing the Telegram display name of the person who created the entry.
- Registration accepts exactly one Google email. Comma-separated multiple emails are rejected for security and clarity.

Default receipt fields established in the chat:

- Receipt No
- Date
- Devotee Name
- Gotram
- Duration
- Reason
- Amount
- Payment Mode

Amount and Payment Mode were initially defined as permanent required system fields.

## OCR

- OCR instructions are generated from the temple's active receipt schema.
- OCR must attempt all visible handwritten fields, including Telugu text, rather than only Amount and Payment Mode.
- Preserve Telugu handwriting as Telugu.
- Partial OCR is valid.
- A missing field must not cause OCR or draft creation to fail.
- Network errors, malformed output, and unreadable images still produce an editable empty/partial draft.
- Guided completion collects whatever OCR missed.
- Receipt 77 is the key sample for validating Receipt No, Date, Devotee Name, Gotram, Amount, Payment Mode, Duration, and Reason.

Provider decisions made in sequence:

1. OpenRouter free models were initially used.
2. Their handwriting quality and recurring quota errors were considered inadequate.
3. Qwen3-VL and other open models were considered.
4. OCR was temporarily put aside while core flows were fixed.
5. Gemini free-tier OCR was added as the primary provider.
6. OpenRouter remains the fallback.
7. `gemini-2.5-flash` was unavailable to new users.
8. `gemini-3.6-flash` returned high-demand errors during image testing.
9. `gemini-3.1-flash-lite` successfully parsed all configured fields from receipt 77 and became the selected model.
10. The Gemini project should remain free with no billing account, providing a ₹0 spending ceiling. Quota exhaustion falls back to OpenRouter and finally to guided manual entry.

## Draft, confirmation, and QR lifecycle

- Drafts persist until explicitly replaced, confirmed, or discarded.
- Do not add expiry to draft or conversation tables.
- Confirmation must use an atomic state transition to prevent duplicate saves.
- Sheet append must be idempotent through the generated receipt code.
- On confirmation:
  1. append to the ledger
  2. save the permanent receipt
  3. delete the draft
  4. update the review message
  5. post the QR
- Discard explicitly deletes the draft.
- QR payload includes a version, short temple ID, and unguessable receipt code.
- QR failure exposes retry without repeating the ledger append.
- Private receipt views are recorded permanently.
- Mark the Sheet row delivered after its first successful private view.
- Confirmed receipts and receipt views remain permanently.

## Status reporting

- All operational dates use IST (`Asia/Kolkata`).
- IST is the timezone, not the currency.
- Money is shown in INR using `₹`.
- Number fields accept positive values, zero, and negative values. Expenses are entered as negative Amount values; they do not use a second field or document shape.
- OCR preserves a leading sign while continuing to normalize printed positive notation such as `₹951/-`.
- `/status` shows Income (sum of positive values), Expenses (signed sum of negative values), and Total (`Income + Expenses`) for the selected day, seven-day period, and all time.
- Cash and UPI are signed net breakdowns and therefore include negative expenses in their payment mode.
- Negative currency renders as `-₹value`, not `₹-value`.
- `/status` includes a graph of the last seven days.
- `/status` includes the seven-day total.
- Users can select a day from the seven-day period to inspect its totals.
- The Google Dashboard heading should use INR for monetary values while the spreadsheet timezone controls date boundaries.

## MongoDB and persistence

- Use MongoDB Atlas through `MONGODB_URI`.
- Do not use Redis.
- Do not use SQLite for production on Vercel.
- MongoDB may be connected through the Vercel integration, but the database remains MongoDB Atlas.
- Collections include temples, receipt drafts, receipts, conversation state, receipt views, and registration reservations.
- Add unique indexes for group IDs, temple IDs, draft IDs, registration reservations, and `(templeId, receiptCode)` where applicable.
- Do not create TTL indexes or scheduled deletion.
- MongoDB is the only process singleton. `MongoDatabase.shared()` takes no arguments, reads only URI/database name from central config, and holds no group, temple, repository, or collection state.
- Reuse one lazy Mongo connection promise and client pool per warm Vercel process, including concurrent first use, and support Vercel pool suspension. Separate serverless processes necessarily have separate pools.
- HTTP handlers do not close the shared pool after each request. Repositories and the rest of the application graph are not singletons.
- The health endpoint checks Mongo without exposing secrets.
- A full-access health check may create and delete a temporary test Sheet.

## Google Drive and Sheets

### Stable product behavior

- Registration collects the temple name and one Google email.
- Create a spreadsheet for the temple.
- Keep temple files together in a configured Drive folder.
- Share the Sheet with the supplied email as a writer where the selected authentication model requires sharing.
- Create configurable `Receipts` and `Dashboard` tabs.
- Activate registration only after creation, initialization, and sharing succeed.
- Use an atomic Mongo reservation to prevent duplicate concurrent registrations.
- Registration reservations do not expire automatically.
- Existing Sheets retain historical rows and columns.
- Dynamic configured fields add stable Sheet columns.
- Every Sheet-dependent operation requires a token that can access the exact stored Sheet ID; token presence alone is insufficient.
- OAuth failures and a definitive configured-Sheet 404 remove the unusable encrypted token and lock the group; transient Google/network failures do not. `/reconnect` reuses an accessible stored Sheet, backfills a missing Drive folder ID from that Sheet's parent, or creates and persists a blank replacement after a definitive 404. Historical MongoDB receipts are not backfilled automatically.
- Every token-vault write or delete owns Telegram command synchronization. Callers must not duplicate token mutation and menu refresh logic.
- Save `Added By` with each confirmed entry.

### Authentication decisions and reversals

The Google authentication design changed several times:

1. The initial plan used OAuth client ID, client secret, and a long-lived refresh token for a real Google account.
2. A service-account approach was requested to avoid OAuth and refresh tokens.
3. Service-account credentials were supplied through environment variables rather than a committed JSON key.
4. A Drive folder ID was still required to keep all ledgers together.
5. Shared Drives were considered, but the target account did not have that option.
6. The personal-Drive/service-account path caused unreliable ledger behavior and was rejected.
7. The design switched back to OAuth.

The later OAuth decision supersedes the temporary service-account implementation. Google Sheets and Drive APIs and an OAuth consent screen/client are required. Each group obtains its own refresh token through the browser callback; that token is encrypted in MongoDB and is not a global environment variable. Only the OAuth client credentials, redirect configuration, and token-encryption key stay in environment configuration.

## Vercel and hosting

- Target Vercel first.
- Vercel Hobby can support a personal, low-volume version with MongoDB Atlas and Google APIs.
- Railway remains an option when the service becomes commercial, needs sustained processes, or outgrows Vercel Hobby limits.
- Vercel CLI is installed globally and should be used for deployment and environment operations.
- Use Production only until a separate development database and integrations exist.
- The temporary dev deployment was removed because it shared production resources.
- The production URL is `https://your_domain`.
- Verify production health after deployment.
- Git commit author information must match an account allowed to deploy the Vercel project.

## Setup and repository scripts

- Keep real setup operations under `setup/`.
- Categorize setup actions by behavior, such as `onetime/` and `vercel/`.
- Keep all automated tests under `tests/` isolated and in-memory.
- Keep the Telegram simulator at `tests/support/telegram-simulator.ts`; its only consumer is the in-memory wiring test suite.
- Keep live provider/deployment verification under `verification/live/` and manual tools under `verification/manual/`.
- Use `setup/actions.json` to describe and select setup actions.
- Keep `package.json` scripts short.
- `push-env` should be interactive and support all environment groups, not only Google.
- Opt-in Google integration verification runs through `verify:live`; it is not part of the test suite.
- Remove obsolete setup scripts.
- Do not expose a public webhook-setup endpoint.
- Register the Telegram webhook and synchronize command menus through protected local setup actions.

## Testing

- Automated tests use in-memory repositories and injected fakes only.
- Mock Google, OpenRouter/Gemini, Telegram, MongoDB, QR generation, Telegram file downloads, clocks, and identifiers at their adapter boundaries.
- The test bootstrap rejects unmocked `fetch` calls and network socket connections so an accidental real integration fails immediately.
- Mirror the `src` feature/platform/Telegram/HTTP hierarchy under `tests`.
- Exercise Telegram wiring through the simulator and real bot pipeline, not a second hand-built router.
- Cover group/private routing, Telegram-admin authorization, conversation isolation, indefinite persistence, explicit replacement/cleanup, registration concurrency, partial/failed OCR, configurable schemas, schema snapshots, callback access, idempotent confirmation, QR retry/viewing, and command scopes.
- Required checks include strict TypeScript, the full test suite, Vercel build, local webhook smoke, and targeted integration tests.
- Keep explicit live MongoDB, Google, Telegram, and OCR verification under `verification`; those commands are never part of `npm test`.

## Branding and home page

- Create a MandirDesk logo.
- Use it on the home page with a matching title and description.
- Link the home page to the Telegram bot.
- Update the Telegram bot profile picture with the logo.
- Avoid excessive empty space on the home page and in bot messages.

## Decision precedence

The main superseded decisions are:

- npm supersedes pnpm.
- MongoDB Atlas supersedes Redis or SQLite for production.
- OAuth supersedes the attempted service-account Google path.
- Gemini free-tier OCR supersedes OpenRouter-only OCR; OpenRouter remains fallback.
- Group command scopes supersede per-user command menus.
- Guided missing-field collection supersedes a generic field-picker step.
- INR labels money; IST only controls date boundaries.
- Normal bot membership supersedes the former blanket bot-administrator requirement.
