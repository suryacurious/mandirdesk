# Google authentication

MandirDesk uses one Google OAuth authorization per Telegram group. The configured group administrator owns the Google Sheet, while MandirDesk stores only the administrator email, Google file identifiers, and an encrypted OAuth refresh token.

## Group authorization flow

1. A Telegram group administrator runs `/register` and supplies the temple name and one Google email address.
2. MandirDesk saves the group in a locked state and immediately posts the Google authorization button. It does not create a Sheet yet.
3. If authorization is needed again, an administrator runs `/reconnect`. Registration and reconnection use the same authorization service, PKCE flow, callback, account check, and token-storage path. The encrypted, short-lived state binds the callback to that temple, Telegram group, administrator, and PKCE verifier.
4. Google must return the exact configured email address, compared case-insensitively. A different account is rejected and its token is never stored.
5. MandirDesk encrypts the refresh token, creates a `MandirDesk` folder and ledger for first-time setup, and unlocks the group.
6. Later `/reconnect` operations retain the existing folder and Sheet IDs. They do not create another ledger.

When the credential is missing or Google reports `invalid_grant`, every group action is locked. Only current Telegram administrators can see and use `/reconnect`; other users are told to ask an administrator. Interactive keyboards and saved conversation state are removed when a locked action is attempted.

`/disconnect` is administrator-only. It calls Google's token revocation endpoint and then removes the encrypted local credential. It deliberately retains the existing folder and Sheet IDs so a later `/reconnect` resumes the same ledger.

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

MandirDesk requests identity, email, Sheets, and `drive.file` scopes. `drive.file` limits Drive access to files created by MandirDesk or explicitly opened with it; the app does not request access to the user's entire Drive.

If a plaintext refresh token is exposed, rotating the AES key does not invalidate that stolen token. Revoke it using either:

- `/disconnect` in the Telegram group; or
- Google Account → Security → third-party connections → MandirDesk → remove access.

After revocation, run `/reconnect` to issue and store a new token. Simply authorizing again is not a guaranteed revocation of a previously stolen token.

## Required production variables

```dotenv
APP_BASE_URL=https://mandirdesk.vercel.app
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=https://mandirdesk.vercel.app/api/google-oauth
GOOGLE_TOKEN_ENCRYPTION_KEY=... # base64-encoded 32 bytes
MONGODB_URI=...
MONGODB_DATABASE=mandirdesk
```

The Google OAuth client must include the exact redirect URI above. The consent screen should be published to Production; Google external apps left in Testing may issue refresh tokens that expire after seven days.

## Migration and legacy variables

The deployment temporarily retains the old global OAuth and service-account configuration fields for rollback and the legacy access-check script. Live Telegram group operations do not use the global refresh token: each existing group remains locked until its administrator completes `/reconnect`.

After all groups have reauthorized and the new integration checks have passed, remove these dead variables and their legacy setup code in a separate cleanup:

- `GOOGLE_AUTH_MODE`
- `GOOGLE_REFRESH_TOKEN`
- `GOOGLE_DRIVE_FOLDER_ID`
- `GOOGLE_SERVICE_ACCOUNT_EMAIL`
- `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`
- `GOOGLE_DELEGATED_USER_EMAIL`

Do not remove `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, or `GOOGLE_TOKEN_ENCRYPTION_KEY`.

## Verification

Run unit tests and the live integration suite before considering the migration complete:

```bash
npm run build
npm test
npm run test:integration
```

The live suite verifies Mongo-backed encrypted token storage, current legacy Google access during migration, ledger-query behavior, and the protected deployed health endpoint. The new per-group OAuth path additionally requires one real administrator `/reconnect` test because Google user consent cannot be automated safely.
