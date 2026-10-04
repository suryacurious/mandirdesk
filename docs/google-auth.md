# Google authentication

MandirDesk uses one Google OAuth authorization per Telegram group. The configured group administrator owns the Google Sheet, while MandirDesk stores only the administrator email, Google file identifiers, and an encrypted OAuth refresh token.

## Group authorization flow

1. A Telegram group administrator runs `/register` and supplies the temple name and one Google email address.
2. MandirDesk saves the group in a locked state and immediately posts the Google authorization button. It does not create a Sheet yet.
3. If authorization is needed again, an administrator runs `/reconnect`. Registration and reconnection use the same authorization service, PKCE flow, callback, account check, and token-storage path. The encrypted, short-lived state binds the callback to that temple, Telegram group, administrator, and PKCE verifier.
4. Google must return the exact configured email address, compared case-insensitively. A different account is rejected and its token is never stored.
5. MandirDesk encrypts the refresh token, creates a `MandirDesk` folder and ledger for first-time setup, and unlocks the group.
6. Later `/reconnect` operations retain the existing folder and Sheet IDs when that Sheet remains accessible. Legacy records that have a Sheet ID but no folder ID discover the Sheet's parent folder and persist it during reconnect. A definitive 404 after reconnect creates a replacement folder and blank ledger and persists their new IDs.

Before a Sheet-dependent group action, MandirDesk verifies that the stored token can open the exact configured Sheet ID. A missing credential, an OAuth failure such as `invalid_grant`, or a definitive Sheet 404 locks every normal action. The unusable token is removed from the encrypted vault. Vault deletion centrally refreshes Telegram commands to the locked state, so callers do not pair token updates and command synchronization in multiple places. After `/reconnect` with the exact configured account, MandirDesk reuses an accessible Sheet; if Google still returns 404, it creates and stores a replacement ledger. The replacement is blank and does not backfill historical MongoDB receipts. Rate limits, Google 5xx responses, and network failures are temporary failures and do not remove the token. Only current Telegram administrators can use `/reconnect`; other users are told to ask an administrator. Interactive keyboards and saved conversation state are removed when a locked action is attempted.

`/disconnect` is administrator-only. It calls Google's token revocation endpoint and then removes the encrypted local credential. It deliberately retains the existing folder and Sheet IDs so a later `/reconnect` can resume that ledger when it still exists.

## Encrypted token storage

Refresh tokens are stored in the MongoDB `googleTokenVault` collection, keyed by MandirDesk's random temple ID—not by Telegram group ID or email address.

Each write uses AES-256-GCM with:

- one independent 32-byte encryption key stored only as the sensitive Vercel environment variable `GOOGLE_TOKEN_ENCRYPTION_KEY`;
- a fresh random 96-bit initialization vector for every write;
- the temple ID as authenticated additional data; and
- an authentication tag that makes modified or swapped ciphertext fail closed.

MongoDB contains only the ciphertext, IV, authentication tag, version, temple ID, and update timestamp. The encryption key is never stored in MongoDB and must never be logged or committed.

Generate the key once:

```bash
openssl rand -base64 32
```

The current implementation intentionally supports one key. Do not replace it casually: existing ciphertext cannot be decrypted without it. A future key-rotation migration must temporarily support both keys, re-encrypt every stored token, verify the migration, and only then remove the old key.

Telegram bot tokens and webhook secrets are not encryption keys and must not be reused for this purpose. Rotating Telegram credentials must never make Google credentials unreadable.

## Google scopes and compromise response

MandirDesk requests identity, email, and `drive.file` scopes. `drive.file` limits Drive access to files created by MandirDesk or explicitly opened with it; the app does not request access to the user's entire Drive or the broad Sheets scope.

If a plaintext refresh token is exposed, rotating the AES key does not invalidate that stolen token. Revoke it using either:

- `/disconnect` in the Telegram group; or
- Google Account → Security → third-party connections → MandirDesk → remove access.

After revocation, run `/reconnect` to issue and store a new token. Simply authorizing again is not a guaranteed revocation of a previously stolen token.

## Required production variables

```dotenv
APP_BASE_URL=https://your_domain
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=https://your_domain/api/google-oauth
GOOGLE_TOKEN_ENCRYPTION_KEY=... # base64-encoded 32 bytes
MONGODB_URI=...
MONGODB_DATABASE=mandirdesk
```

The Google OAuth client must include the exact redirect URI above. The consent screen should be published to Production; Google external apps left in Testing may issue refresh tokens that expire after seven days.

## OAuth-only configuration

The old global refresh-token, global Drive-folder, auth-mode, service-account, and delegated-user settings have been removed. Every live Google operation now resolves the encrypted token and Drive folder belonging to the Telegram group's temple record.

Keep `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and `GOOGLE_TOKEN_ENCRYPTION_KEY`; these are the shared OAuth application settings, not group credentials.

## Verification

Run unit tests and the live integration suite before considering the migration complete:

```bash
npm run build
npm test
npm run verify:live
```

The live suite verifies Mongo-backed encrypted token storage, access through a connected group's credential, ledger-query behavior, and the protected deployed health endpoint. A new authorization still requires one real administrator `/reconnect` test because Google user consent cannot be automated safely.
