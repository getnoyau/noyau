# OpenID Connect (OIDC) SSO

Noyau supports standard **OpenID Connect 1.0** Single Sign-On using the **Authorization Code flow with PKCE (`S256`)** and cryptographic **JWKS ID-token verification** (`RS256/384/512`, `PS256/384/512`, `ES256/384/512`, `EdDSA`).

It works out of the box with **Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID, GitLab**, and any compliant OIDC 1.0 provider.

## Setup in 3 steps

1. Open **Administration › Accounts › SSO (OpenID Connect)** in Noyau and copy the **Redirect / Callback URI**:
   ```
   https://<your-noyau-host>/api/auth/oidc/callback
   ```
2. Create an OIDC application in your identity provider with:
   - **Redirect URI**: the callback URL copied above
   - **Grant type**: Authorization Code (PKCE `S256` enabled)
   - **Scopes**: `openid email profile`
3. Paste the **Issuer URL**, **Client ID**, and optional **Client Secret** (encrypted at rest via `SecretBox`) in Noyau, click **Test discovery**, then enable SSO and **Save**.

## Account matching & provisioning

- **Existing accounts only (default)**: matches the user by previously linked OIDC `sub` or by verified `email` on an existing Noyau account. An address the provider marks as unverified is ignored. Administrator accounts are only matched when the provider sends `email_verified: true`; some providers (Microsoft Entra ID) leave it out, so administrators keep signing in with their password there.
- **Auto-create (pending admin approval)**: creates a new member account in `pending` state until an administrator approves it.
- **Auto-create active member**: creates a member account immediately with safe default permissions (`agents`, `terminal`, `vault`, `fullAccess` disabled until granted by an admin). Optionally restrict sign-ups to specific **Allowed email domains** (e.g. `acme.com`).
