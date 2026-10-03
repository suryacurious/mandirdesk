# Google authentication

MandirDesk supports two Google authentication modes: user OAuth and Google service accounts. Both modes use short-lived Google access tokens automatically; they differ in which long-lived credential starts that process and who owns or accesses the spreadsheets.

## Choose an authentication mode

| Mode | Best fit | Durable credential | Important limitation |
| --- | --- | --- | --- |
| `oauth` | Personal Gmail, or a Workspace user who should own the Sheets | OAuth refresh token | The user can revoke the grant; an external consent screen left in Testing produces refresh tokens that expire after seven days |
| `service_account` | Google Workspace Shared Drive, or domain-wide delegation | Service-account private key | A service account has no personal Drive storage quota and should not be used to own files in a consumer My Drive |

`oauth` is the default. Existing deployments remain compatible without setting `GOOGLE_AUTH_MODE` explicitly.

## OAuth mode

Set these values:

```dotenv
GOOGLE_AUTH_MODE=oauth
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REFRESH_TOKEN=...
GOOGLE_DRIVE_FOLDER_ID=...
```

Generate the refresh token with:

```bash
npm run setup -- authorize-google
```

Before generating the production token, publish the Google OAuth consent screen to **Production**. For an external application left in Testing, Google limits refresh-token lifetime to seven days. Generate a new token whenever the configured Google scopes change.

### Token lifecycle

1. `GOOGLE_REFRESH_TOKEN` is the bootstrap credential and is loaded when the application starts.
2. Before the first Google request, an injected `GoogleRefreshTokenStore` may replace that bootstrap value with a newer persisted refresh token.
3. The Google client exchanges the refresh token for a short-lived access token and refreshes access tokens automatically.
4. Access tokens stay in the warm function instance and are deliberately not persisted.
5. If Google returns a replacement refresh token, the client passes it to `GoogleRefreshTokenStore.save()` when a store is connected.

Google normally returns a refresh token only during authorization, not during every access-token refresh. Persistence therefore protects a newly issued replacement; it does not manufacture a valid token after Google revokes the grant.

The storage contract is:

```ts
interface GoogleRefreshTokenStore {
  load(): Promise<string | undefined>;
  save(refreshToken: string): Promise<void>;
}
```

The contract is implemented in the authentication layer, but no mutable store is currently wired into the production application. Until one is connected, Vercel's `GOOGLE_REFRESH_TOKEN` Secret remains the durable source of truth.

## Service-account mode

Set these values:

```dotenv
GOOGLE_AUTH_MODE=service_account
GOOGLE_SERVICE_ACCOUNT_EMAIL=mandirdesk@PROJECT_ID.iam.gserviceaccount.com
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
GOOGLE_DRIVE_FOLDER_ID=...
```

For the preferred Workspace setup:

1. Create a service account and JSON key in Google Cloud.
2. Enable Google Sheets API and Google Drive API in the project.
3. Add the service-account email to the Workspace Shared Drive as Contributor or Content Manager.
4. Put the target folder inside that Shared Drive and configure its folder ID.

For domain-wide delegation, a Workspace administrator must authorize the configured Drive and Sheets scopes, and the application must also set:

```dotenv
GOOGLE_DELEGATED_USER_EMAIL=workspace-user@example.com
```

The JWT client creates short-lived credentials automatically. There is no OAuth refresh token or user-consent flow in this mode.

## Vercel Secrets

Store credentials as Vercel **Secret** environment variables. Secrets are encrypted, injected into every function invocation, and cannot be read back from the dashboard after creation. The setup helper sends secret values through stdin:

```bash
npm run setup -- push-vercel-env
```

The helper uploads only the credential set for the selected authentication mode. It does not delete credentials left over from the other mode.

Changing a Vercel environment variable does not update an existing deployment. Redeploy after adding, replacing, or rotating a Google credential. For that reason, Vercel Secrets are a good bootstrap store but are not a live write-back backend for `GoogleRefreshTokenStore`: automatic Vercel write-back would require a Vercel management token, an environment-variable update, and a redeployment.

Never log client secrets, private keys, refresh tokens, access tokens, or Vercel management tokens.

## Migration and switching modes

### Existing OAuth deployment

No new secret is required. The existing client ID, client secret, refresh token, and folder ID continue to work because the default mode is `oauth`. Adding `GOOGLE_AUTH_MODE=oauth` is optional housekeeping.

After deployment, run:

```bash
npm run test:integration
```

The integration test verifies token acquisition, folder access, temporary spreadsheet creation and deletion, and protected Production health.

### OAuth to service account

1. Confirm the target is a Workspace Shared Drive, or configure domain-wide delegation.
2. Add the service account to the Shared Drive and verify it can create files in the configured folder.
3. Set the service-account variables and change `GOOGLE_AUTH_MODE` to `service_account`.
4. Redeploy and run the integration test.
5. Only after verification, remove `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` from Vercel if they are no longer needed.

### Service account to OAuth

1. Publish the consent screen to Production and authorize the spreadsheet-owning user.
2. Set the OAuth variables and change `GOOGLE_AUTH_MODE` to `oauth`.
3. Redeploy and run the integration test.
4. Only after verification, remove the service-account email, private key, and delegated-user variable.

## Failure recovery

- `invalid_grant`: the refresh token was revoked, expired, issued from an external app still in Testing, or invalidated by account/admin policy. Fix the consent-screen status or policy, run the authorization helper again, replace the Vercel Secret, and redeploy.
- Folder access failure: verify `GOOGLE_DRIVE_FOLDER_ID` is a folder and the OAuth user or service account has permission to create files there.
- Service-account storage/quota failure: use a Workspace Shared Drive or domain-wide delegation rather than a consumer My Drive folder.
- Private-key parsing failure: preserve the full PEM value. Literal `\n` sequences are supported and converted to newlines at runtime.
- Persisted-token-store failure: initialization fails if the configured store cannot load. A later failure to save a replacement token is logged without printing the token.

Run `npm run test:integration` after every credential, scope, folder, or authentication-mode change. Do not consider a migration complete until the temporary Sheet create/delete check succeeds.
