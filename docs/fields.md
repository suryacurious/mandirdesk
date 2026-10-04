# Configurable Receipt Fields — Session Decisions and Steering

This document records the product decisions, implementation direction, corrections, incidents, and deployment steering from the configurable receipt-fields session. It intentionally covers only the information present in that session.

## Product objective

Receipt questions must be configurable per group instead of being fixed project-wide. Administrators must be able to:

- Add custom fields.
- Keep every field name unique, with case-insensitive duplicate prevention.
- Delete custom fields.
- Enable or disable fields independently from whether they are required.
- Reorder the questions asked during guided entry.
- Configure allowed options and their order.
- Choose how each field is rendered and validated.
- Use the same resolved group field configuration for guided entry and OCR.

Project fields seed a new group. After creation, the group schema owns its labels, order, required state, active state, choices, OCR instructions, and other logical question configuration.

## Required and active are different

These settings have separate meanings:

- **Required** controls whether the user may skip the question.
- **Active** controls whether guided entry and OCR ask for the field at all.
- An inactive field remains visible in settings and can be enabled again.
- Disabling or removing a field must never remove its spreadsheet column or existing data.

The settings UI was changed to use explicit labels:

- `Require answer — no skip` / `Allow skip — make optional`
- `Disable field — stop asking` / `Enable field — ask again`

## Field types

Administrators can define these field types:

- **Text** — accepts free-form information, such as a reason or note.
- **Date** — uses the existing calendar/date-selection experience.
- **Number** — accepts signed decimal input, including positive values, zero, and negative values. Amount uses negative values for expenses.
- **Allowed options** — displays configured buttons, like the existing Cash/UPI selection.

Type selection uses buttons rather than requiring users to type internal type names. Existing fields expose a `Change field type` action. Allowed-option values must be non-empty and unique without regard to case.

Guided user input for Number fields rejects mixed text but does not impose a positivity rule. OCR preserves a leading `-` or `+`, remains tolerant of printed currency notation such as `₹951/-`, and normalizes that notation to a number without mistaking the printed `/-` suffix for a negative sign.

## Uniqueness and deletion

- Custom field labels must be unique within a group, case-insensitively.
- Choice values within a field must also be unique, case-insensitively.
- Only custom fields can be deleted through settings.
- Project/default fields cannot be deleted; eligible ones can be disabled instead.
- Custom fields use stable generated keys rather than label-only keys, so deleting and later recreating a similarly named field does not accidentally bind it to the retired spreadsheet column.

Deleting a custom field removes it from the group schema in MongoDB. There is no deleted-field tombstone in MongoDB.

## Question order

Question order is a dedicated settings screen showing numbered fields and contextual up/down controls. The stored `displayOrder` drives:

- Guided-entry question order.
- The ordered field configuration supplied to OCR.
- Settings presentation.

An earlier reorder implementation appeared to succeed but did not persist. The resolver returned defensive field copies, and the swap was applied to those copies. The correction locates the authoritative fields in the group schema and swaps their stored `displayOrder` values.

The original up/down arrows on the individual field screen were misleading because both led back to the full menu. They were removed from that screen, leaving one clearly labelled back action and a dedicated question-order editor.

## Shared field resolution

`GroupFieldResolver` is the common source for group fields. Guided entry, OCR, draft snapshots, settings, and schema operations use the same resolved group configuration rather than independently rebuilding field lists.

This prevents situations such as adding `Notes` in group settings but not seeing it in guided entry or the OCR prompt.

## MongoDB and Google Sheets separation

MongoDB stores only logical field configuration:

- Stable field key
- Label
- Type
- Required/optional state
- Active/inactive state
- OCR hint
- Allowed options
- Display order

MongoDB does **not** store:

- Google Sheet column numbers
- Deleted-field tombstones used to preserve columns

Physical column identity belongs entirely to Google Sheets developer metadata.

## Sheet column metadata

MandirDesk uses developer metadata with the key `mandirdeskColumn`.

Metadata values identify columns using stable logical identities, including:

- `system:code`
- `system:loggedAt`
- `system:delivered`
- `system:addedBy`
- `field:<field-key>`
- `retired:field:<field-key>` for a removed custom field

Behavior:

- Moving a Sheet column manually is safe because its developer metadata moves with it.
- Renaming a configured field updates the header at the metadata-bound column.
- Disabling a field marks its header inactive but preserves the column and data.
- Deleting a custom field retires its metadata binding; the column and existing values remain untouched.
- Retired columns are considered occupied and are not reused for newly created fields.
- Adding a new field allocates an available column or appends a new one.
- No field operation deletes a spreadsheet column.

## Metadata reconciliation

Whenever MandirDesk touches the ledger, it reconciles the logical schema with Sheet metadata. This happens during operations such as:

- Schema/settings changes
- Receipt append
- Ledger snapshot/query
- Delivery marking

If required developer metadata is missing, MandirDesk reads the full receipt sheet, uses existing headers where they can be identified safely, recreates metadata, and adds a new column rather than overwriting an occupied unknown column.

Manual Sheet edits do not currently generate an immediate push event because no Google Sheets edit webhook is installed. Reconciliation occurs on the next MandirDesk ledger operation.

## Metadata incident found in logs

Delete and add-field operations failed because the receipt sheet had accumulated approximately 1,020 duplicate metadata entries for only 14 logical keys.

Root cause: Google may omit a zero-valued `sheetId` when serializing developer metadata. The code treated the omitted value as different from receipt sheet ID `0`, failed to recognize existing metadata, and created another copy on every synchronization.

Correction:

- Treat an omitted metadata `sheetId` as `0` for the receipt sheet.
- Detect duplicate metadata IDs.
- Remove duplicates in bounded batches while retaining one stable binding per key.

The affected production sheets were reconciled to unique metadata bindings.

## User-facing error policy

Internal errors from Google, MongoDB, schema synchronization, or other integrations must never be shown directly to users.

- Safe validation errors use an allowlisted `SchemaInputError` message.
- Unexpected errors are logged server-side.
- Users receive a generic retry message.

This policy was added after raw deletion errors were exposed in Telegram.

## Conversation and menu cleanup

Starting a field edit or type-change conversation originally left the previous settings message and keyboard behind as a dead menu.

The final behavior deletes the old field-settings message before starting rename, OCR-hint, choice, or type editing. The new prompt becomes the only active interaction.

## Minimum-field protection

The normal settings flow cannot leave a group with zero fields:

- Only custom fields can be deleted.
- Project/default fields cannot be deleted.
- `Amount` and `Payment Mode` cannot be disabled.
- Therefore guided entry and OCR retain at least those two active fields.

If MongoDB were manually corrupted so that every field disappeared, guided entry and OCR would receive an empty schema. Guided entry could create an empty draft, OCR would extract nothing, and Sheet/dashboard synchronization could fail because it expects Amount and Payment Mode. The UI prevents this state; direct database corruption is not automatically repaired at read time.

## Database migration decision

No runtime legacy fallback was wanted. A one-time production migration was used instead.

The migration:

- Converted `money` types to `number`.
- Removed `sheetColumn` from group schemas.
- Removed deleted custom-field tombstones from group schemas.
- Cleaned stored draft and receipt schema snapshots.
- Synchronized Sheet metadata so removed fields became retired bindings before their MongoDB tombstones disappeared.

Production result:

- 1 temple/group schema migrated.
- 88 receipt/draft schema snapshots migrated.

After successful execution, the migration script was deleted and the existing commit was amended as requested.

## Deployment steering and outcomes

The work initially moved to a newly created `feature/login` branch with an instruction to deploy to development. That direction was then explicitly overridden: the field work was to go to `master` and production.

The main field metadata/type change was amended and deployed from `master` as commit `2c2f9d3` (`Move receipt field layout into Sheet metadata`). The stale settings-menu correction was later applied to the latest remote `master` as commit `33b0b2b` (`Remove stale settings menu before field edits`).

During the final menu fix, the shared workspace had been switched to `feature/login` and contained unrelated uncommitted login work. That work was preserved. Only the menu fix was moved into an isolated checkout based on the latest remote `master`, tested, pushed, and deployed.

That historical deployment was verified at the time it was made. Current local verification and test counts are recorded by `npm run typecheck`, `npm test`, and `npm run smoke:webhook`; this document does not claim that an old branch or deployment is still current.
