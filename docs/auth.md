# Authentication decisions

This document records the Google authentication decisions made during the October 2026 implementation session. It describes the intended product behavior and the reasons behind it.

## Chosen authentication model

MandirDesk uses Google user OAuth per Telegram group. It does not use one global refresh token for every group, and it does not depend on a Google service account for ordinary Gmail users.

A service account is not a general replacement for a user account. It can access files explicitly shared with the service account, or operate in a Google Workspace environment with the required Shared Drive or domain-wide delegation setup. Domain-wide delegation requires a Workspace administrator and cannot impersonate a normal personal Gmail account. That made it the wrong default for this bot.

An OAuth consent screen left in Google’s Testing status can produce refresh tokens that expire after seven days. The app must use a Production consent configuration for persistent use.

## Group ownership and stored identity

Each Telegram group stores one configured administrator email address. MandirDesk does not build a user-profile database or store OAuth tokens for every Telegram user.

The Google account completing authorization must exactly match the configured administrator email, compared case-insensitively. A token returned for any other account is rejected and is never saved.

Changing the configured administrator email is a future feature. The product must warn that existing data will not automatically be copied to the new account.

## Registration and reconnection

Registration and reconnection use the same `GoogleConnection`, OAuth client construction, PKCE implementation, callback, email validation, encrypted token store, and ledger setup method.

The flow is:

1. A current Telegram group administrator runs `/register` and supplies the temple name and one Google email address.
2. MandirDesk saves the group in a locked state and sends an authorization button immediately.
3. `/reconnect` generates the same authorization flow when authorization is needed again.
4. The OAuth request uses PKCE with a fresh verifier and SHA-256 challenge.
5. The OAuth state is short-lived and authenticated with AES-256-GCM. It binds the temple ID, Telegram group ID, initiating user ID, expiry, and PKCE verifier.
6. Google redirects to MandirDesk’s HTTP callback. The user does not need to manually return data to Telegram.
7. The callback decrypts and validates state, exchanges the code with its PKCE verifier, reads the Google account email, and rejects any account other than the configured administrator.
8. The callback encrypts the refresh token, completes first-time ledger setup if necessary, refreshes the Telegram command scopes, and sends the result into the originating group.

The callback knows the correct group from the encrypted state and verifies that group against MongoDB before saving anything.

The Production redirect URI is exactly:

```text
https://your_domain/api/google-oauth
```

It must be registered under **Authorized redirect URIs** on the matching Google OAuth **Web application** client. Scheme, host, path, case, and trailing slash must match exactly. Google’s `flowName=GeneralOAuthFlow` value is an internal Google error-page marker and is not sent by MandirDesk.

## Existing ledger reuse

First-time authorization creates the MandirDesk folder and spreadsheet. Later `/reconnect` operations retain the stored folder and Sheet IDs when Google can still open that Sheet. An expired or revoked token alone never creates a second Sheet. If verification after an exact-account reconnect returns a definitive Google 404, MandirDesk creates a replacement folder and blank ledger and persists their IDs. Existing MongoDB receipt history is not backfilled into that replacement ledger.

## Token persistence and encryption

Refresh tokens are stored per group in MongoDB’s `googleTokenVault` collection. MongoDB stores ciphertext rather than plaintext.

Encryption uses:

- AES-256-GCM;
- one independent 32-byte base64 key in `GOOGLE_TOKEN_ENCRYPTION_KEY`;
- a fresh random 96-bit IV for every write;
- the temple ID as authenticated additional data; and
- an authentication tag so modified or swapped ciphertext fails closed.

The MongoDB document contains the temple ID, ciphertext, IV, authentication tag, version, and update time. The encryption key remains in Vercel’s protected environment configuration and is not stored in MongoDB, logged, or committed.

The implementation intentionally supports one encryption key for now. Key rotation is deferred. A future rotation must support the old and new keys during migration, re-encrypt and verify every record, and remove the old key only after completion.

Rotating the encryption key does not revoke a refresh token that an attacker already decrypted. `/disconnect` calls Google’s revocation endpoint before deleting the encrypted local token. A user can also invalidate access from Google Account security settings. Reauthorization alone must not be treated as guaranteed revocation of an exposed older token.

## Token use and process isolation

Google access tokens remain short-lived and are refreshed automatically from the stored refresh token by the Google client library. If Google returns a rotated refresh token, MandirDesk persists it back into the same encrypted group record.

There is no process-wide singleton token cache. Each ledger operation loads that group’s encrypted token and creates a fresh Google client, preventing one group’s credential or client failure from spreading through shared mutable state.

MongoDB is the deliberate exception: one lazy `MongoDatabase` singleton owns one connection promise and pool per warm process. `MongoDatabase.shared()` reads only URI and database name from central configuration; it accepts no group, temple, collection, or repository arguments. Repositories and application dependencies remain ordinary objects that share this connection. Concurrent first use awaits the same promise, HTTP handlers do not close the pool after each request, and Vercel may suspend it through `attachDatabasePool`. This does not create one connection across the whole deployment—separate serverless processes still own separate pools.

Missing tokens, Google authorization failures, and a definitive failure to access the exact configured Sheet lock the group and require recovery. The unusable token is removed from the encrypted vault, and that vault update refreshes Telegram commands to the locked state. On `/reconnect`, MandirDesk reuses a Sheet that is still accessible or replaces it after a definitive 404. Rate limits, Google 5xx responses, network failures, and credential-store outages are reported as temporary service problems; they do not delete a valid token or falsely require reauthorization.

## OAuth scopes

The final authorization request contains only:

```text
openid
email
https://www.googleapis.com/auth/drive.file
```

The broad `https://www.googleapis.com/auth/spreadsheets` scope was removed because its consent text grants access to all spreadsheets. The Sheets API accepts `drive.file` for the create, read, write, batch-update, values, and developer-metadata operations MandirDesk uses.

`drive.file` is Google’s narrowest editable per-file scope. It allows access to Drive files created by or explicitly used with the OAuth application. Google OAuth cannot restrict a token to one literal spreadsheet ID, but MandirDesk stores and operates on the group’s specific Sheet ID.

Incremental scope carry-forward was removed from authorization so a new request does not deliberately re-include an older broad grant. To fully remove a previously approved broad scope, revoke the existing MandirDesk Google connection and authorize again with a fresh `/reconnect` link. The broad Sheets scope should also be removed from the Google Cloud consent screen’s Data Access configuration.

## Authorization and access policy

The reusable access policy evaluates a role, requested action, and active locks. It currently covers Google authorization and is designed to accept future locks such as billing without duplicating middleware.

When Google authorization is missing:

- a current Telegram administrator may use `/reconnect` or its reconnect button;
- members are told to ask an administrator;
- other commands and callbacks are blocked;
- stale interactive keyboards are removed; and
- persisted conversation state for the blocked action is cleared.

Privileged operations such as `/register`, `/reconnect`, `/disconnect`, and `/settings` verify the sender’s current Telegram administrator status during execution. The bot itself does not need to be a Telegram group administrator.

## Deployment configuration

The cipher key belongs in local ignored configuration and Vercel Production and must never be printed or committed. The global refresh token, auth-mode, service-account, delegated-user, global Drive-folder, and bot-admin requirement settings have been removed. The user-OAuth flow requires the Google client ID, client secret, exact callback URI, MongoDB settings, and token-encryption key.

## Verification completed during the session

Verification included TypeScript builds, the full unit suite, encrypted Mongo token round trips, real Google OAuth refresh and Drive create/delete access, ledger-query integration, and the protected Production health endpoint. Unit coverage includes PKCE binding, opaque state, exact-email rejection, token encryption and tamper failure, token revocation, existing-Sheet reuse, authorization locks, and role-specific command scopes.

The user subsequently verified that the real authorization flow worked end to end.
