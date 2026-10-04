# Commands and interaction decisions

This document records the Telegram command, menu, receipt, Sheet, status, and query behavior decided during the October 2026 implementation session.

## Command model

Group commands are:

- `/help` — show the existing textual guide and currently relevant command list;
- `/register` — register an unregistered group and begin Google authorization;
- `/reconnect` — reauthorize the configured Google administrator account;
- `/disconnect` — revoke Google access and remove the encrypted group token while retaining the existing Sheet and folder IDs;
- `/adddetails` — guided conversational receipt entry;
- `/addphoto` — OCR-assisted receipt entry from a photo;
- `/status` — daily, seven-day, period, and whole-ledger totals;
- `/query` — ask a stateless natural-language question about the complete ledger;
- `/settings` — administer receipt fields and Sheet behavior.

The old `/login` and `/disconnectgoogle` names are not used. `/reconnect` is the registration-compatible authorization entry point, and `/disconnect` is the final revocation command.

Private `/start <payload>` opens a receipt QR/deep link. Plain private `/start` explains that a receipt link is required. Group `/start`, `/addquick`, and `/cancel` are not part of the command set.

## Role-aware Telegram command scopes

MandirDesk continues to send `setMyCommands` refreshes after registration, reconnection, disconnection, group admission, a Telegram basic-group-to-supergroup upgrade, `/help`, and command synchronization. `/help` remains a textual guide and a backup entry point; it was not converted into a button-only interface.

The refreshed slash-command scopes must always respect both group state and the sender’s Telegram role:

| Group state | Members | Current Telegram administrators |
|---|---|---|
| Unregistered | `/help` | `/help`, `/register` |
| Registered but Google authorization missing | `/help` | `/help`, `/reconnect` |
| Connected | `/help`, `/adddetails`, `/addphoto`, `/status`, `/query` | Member commands plus `/settings`, `/disconnect` |

Telegram automatically applies its `chat_administrators` scope based on the sender’s current role. Every privileged handler also independently checks the sender’s live administrator status, so command visibility is not the security boundary.

The bot itself does not need to be a group administrator. The former blanket bot-admin middleware and promotion prompt were removed. When the bot is added to a group, its message follows stored state:

- unregistered: tell an administrator to use `/register`;
- registered but locked: tell an administrator to use `/reconnect`;
- connected: direct users to `/help`.

## Telegram menu caching and transition controls

Telegram clients can cache an already-open slash-command menu even after the Bot API has accepted new scopes. Repeated command synchronization cannot force the client UI to repaint immediately.

The final approach preserves the normal state-specific slash-menu refresh and adds immediate message buttons at state transitions. The buttons call the same `GroupContext` methods as slash commands; they do not duplicate registration, receipt, query, settings, or authorization logic.

After successful Google authorization, the shared group message exposes only public connected actions:

- Add details;
- Add photo;
- Status;
- Query.

Administrator-only actions remain in the administrator command scope. Every button and command still passes through the common access policy and the action’s own authorization checks. After disconnect, the initiating administrator receives a reconnect control. Registration already provides the Google authorization button directly.

## `/help` behavior

`/help` remains a text response, not a replacement menu.

- In an unregistered group it explains MandirDesk, shows `/help`, and tells administrators about `/register` while telling members to ask an administrator.
- In a locked group it tells an administrator to run `/reconnect`, or tells a member to ask an administrator.
- In a connected group it lists receipt entry, status, query, and help commands; administrators also see settings guidance.

The access policy allows `/help` while Google is locked so it can provide recovery guidance.

## Registration and authorization commands

Only a current Telegram administrator may run `/register` or `/reconnect`. Registration asks for the temple name and exactly one Google email address, saves the group before creating a Sheet, refreshes the locked command scopes, and immediately sends the shared Google authorization button.

`/reconnect` uses the same authorization service and callback as registration. It reuses the stored Sheet and folder IDs when the Sheet still exists. If Google confirms that the stored Sheet no longer exists or is inaccessible to the reconnected account, MandirDesk creates a replacement folder and ledger and persists their IDs. A different Google account is rejected before its token is stored. Replacement does not copy historical MongoDB receipts into the new Sheet.

Only a current administrator may run `/disconnect`. It revokes the Google refresh token before deleting the encrypted local token and then refreshes the group into its locked command state.

## Receipt conversations and completed controls

`/adddetails` and `/addphoto` replace that user’s older active receipt conversation in the same group. Conversations persist without automatic expiry until replaced or completed.

Receipt entry, OCR review, corrections, choices, date selection, confirmation, and discard controls all belong to one receipt thread. Once a receipt is completed or the interaction is otherwise no longer valid, every related inline keyboard must be removed or disabled. This applies to both conversational prompts and correction/review messages.

Completed or stale Skip buttons must not remain actionable. When a Skip control under an interactive question such as `Skip reason?` is clicked, the message becomes `Skip reason? - Skipped` and its keyboard is removed. This is a message update, not a new explanatory reply.

Only the receipt creator or a current Telegram administrator may operate a draft’s correction and confirmation buttons. Receipt confirmation is atomic, requires configured mandatory fields, and is idempotent.

## Sheet field identity and column movement

Sheet writes are keyed by stable field identity rather than visible column position. Each column carries Google developer metadata containing the field key.

Before saving, MandirDesk reads the existing Sheet metadata. If the required metadata exists, it uses it; if metadata is missing, it matches the configured field/header and adds the missing information. This allows users to reorder whole columns without breaking later writes.

The design does not rely on hidden columns. Moving or revealing columns must not destroy field identity. Visible headers may be synchronized from the configured schema while developer metadata remains the durable key/value mapping.

Receipt rows are saved idempotently: MandirDesk checks whether the receipt code already exists before appending. Existing information is reused or updated as appropriate; missing information is added instead of creating duplicate receipts.

## Fields and settings

`/settings` checks the sender’s current Telegram administrator status at execution time. Administrators can add fields, rename fields, change OCR hints and types, manage choice options, change required/optional behavior, activate or deactivate fields, reorder questions, and retire custom fields.

Question order drives guided entry and OCR. Stable Sheet metadata, not question order, determines the physical target column. Amount and Payment Mode remain active because totals and formulas depend on them. Deleting a custom field stops future prompting but preserves its existing Sheet column and historical data.

Changing the configured administrator email is intentionally deferred. When implemented, it must warn that existing data will not automatically be copied.

## Totals and status

`/status` supports both recent activity and totals for the complete ledger. Every selected-day, seven-day, and all-time section reports:

- Income: the sum of amounts greater than zero;
- Expenses: the signed sum of amounts less than zero;
- Total: `Income + Expenses`;
- Cash and UPI: signed net totals for each payment mode.

Negative currency is rendered with the sign before the symbol, for example `-₹450`. The seven-day graph uses the net daily total and day buttons allow inspection of each reported date.

Date boundaries use the configured `Asia/Kolkata` timezone. No new receipt or MongoDB document shape is introduced: expenses use the existing numeric Amount field.

## `/query`

`/query <question>` answers immediately. Plain `/query` starts a force-reply conversation so the user can send the question as the next reply.

Each invocation uploads the current Sheet snapshot and that one user question to the LLM. Query history is not stored or sent. The system prompt requires a direct answer, forbids follow-up questions, treats Sheet cells as untrusted data rather than instructions, and asks the model to make a reasonable interpretation when wording is ambiguous.

Gemini is the primary provider, matching the OCR provider order. OpenRouter is the fallback. OCR and query share provider wiring and fallback structure while keeping their own payload and prompt construction.

The model is instructed to return Telegram-renderable HTML using only supported tags. MandirDesk sanitizes/falls back to plain text if Telegram rejects the formatted response. Query responses must remain concise and within Telegram message limits.

The privacy disclosure states that when `/query` is used, the Google Sheet ledger information and the user’s question are shared with the configured AI provider to produce the answer.

## Verification expectations

Command work is not complete until it has passed the TypeScript build, unit tests, and relevant live integration checks. Tests cover role/state command scopes, access-policy decisions, conversation replacement, stale Skip cleanup, field ordering, Sheet idempotency, totals, stateless query behavior, Gemini/OpenRouter fallback, and Google/Mongo production health.
