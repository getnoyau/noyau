# Subscription credential broker: investigation

The sandbox currently exposes OAuth credential files to member processes. A read-only bind prevents modification, not disclosure: a member or code run by its agent can read and exfiltrate the tokens over the network. Disabling subscription sharing must prevent both primary and Noyau-managed account credentials from being mounted. Existing sandboxes must be restarted for mount changes to take effect.

A local token-injecting HTTP proxy is not a safe drop-in replacement for the existing CLI subscription sessions. It would need a supported engine endpoint and authentication contract, request-level authorization, destination restrictions, TLS verification, per-member isolation and lifecycle management, rate limits, revocation, redaction, and careful handling of streaming and token refresh. A generic CONNECT or arbitrary-URL proxy would merely provide another way to steal or misuse the credential. The present code does not establish such a supported contract for any of the shared subscription engines, so deploying a speculative proxy would create a false security boundary.

Before implementation, select a provider-supported delegation mechanism and verify its terms and CLI compatibility; prototype an authenticated, capability-scoped broker with a fixed upstream and no token-returning endpoint. Test cross-member access, malformed and redirected requests, header injection, revocation, credential rotation and streamed responses. Document that a broker still permits use of the owner's quota and cannot prevent prompt/data exfiltration by a malicious authorized user.

## Terms constraint and Console API key broker (2026-12-03)

Claude Code's legal and compliance page forbids routing requests through Free, Pro, Max or Ultra plan credentials on behalf of other users and intermediating Claude.ai credentials or session tokens. A broker injecting the owner's subscription token for members is therefore ruled out, and the current read-only sharing of subscription files falls under the same rule. No documented delegation mechanism was found for Codex or Antigravity.

`server/credential-broker.js` implements the permitted variant: an LLM gateway for a Console API key (`sk-ant-…`).

- Loopback listener; each member agent receives `ANTHROPIC_BASE_URL` and a random `ANTHROPIC_AUTH_TOKEN` capability bound to the member and the agent. Relaunching an agent revokes its previous capability; revocation by member or globally (key removed, sharing off).
- Fixed upstream `https://api.anthropic.com`, only `POST /v1/messages` and `/v1/messages/count_tokens`, no encoded or extra query paths, no endpoint returning a credential.
- Header allowlist: incoming auth, cookies, host and forwarding headers dropped; `oauth-*` betas removed; the key is injected as `x-api-key`, read at each request (rotation applies immediately) and refused if it contains a line break.
- Redirects are neither followed nor relayed (`location` dropped); `set-cookie` dropped; streamed responses piped as they arrive; body size and per-agent concurrency limits; refused requests close the connection.
- The key is sealed at rest (`BrokerKeyStore`, AES-256-GCM, 0600) and only its last four characters are shown.
- Tests: cross-member access, malformed and redirected requests, header injection, revocation, rotation, streaming, limits (`server/credential-broker.test.js`).

The broker spends the owner's API budget and cannot stop an authorised member from sending data to the model.

## Member access modes (founder decision, 2026-12-03)

The admin picks a mode for the instance and may override it per member (`server/member-engine-access.js`, Administration › Connexion et inscriptions, and each member's card):

| Mode | Claude | Codex, Antigravity | Owner credential files in the sandbox |
|---|---|---|---|
| `apiKey` | Broker capability (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`), onboarding keys seeded without `oauthAccount` | Member's own account | None |
| `subscription` (default, recommended) | Read-only shared files (interim mirror below), under a permanent terms and exposure warning; no blocking confirmation | Same | Mounted read-only |
| `own` | Member's own account | Member's own account | None |

- Default (founder decision, 3 December 2026, like account auto-switch): `subscription` for new installs and for members without an explicit choice. Migration, run once (`memberAccessMigration: 2`): no stored mode → `own` if sharing was turned off, else `subscription`; the `own` that 0.290.0 wrote by itself on installs without members (still no member, no per-member choice) → `subscription`; any other stored choice is kept. The legacy `shareSubscriptions` flag is kept in step.
- Capabilities are issued in `agentSandbox().wrap` per tmux session, revoked when the session is killed, when the member is disabled or removed, and refused at request time once the member's mode is no longer `apiKey`. Removing the key is refused while a member still uses it, and revokes every capability.
- Port and capability hashes persist (`credential-broker/grants.json`, 0600) so agents survive a Noyau restart.
- Known limit: the capability is passed through `bwrap --setenv`, so host users who can list processes see it. It is scoped to one agent and the two model endpoints, never the key itself.

## Interim mirror

Each selected engine's shared JSON credential is mirrored under the server data directory and mounted read-only. The server watches the source directory and polls every minute, updating the same mirror inode in one fixed-size write (4096 bytes, or 8192 for larger JSON). This relays host-side atomic replacements to already running member sandboxes while sharing remains enabled; disabling sharing stops further mirror updates. A concurrent-read test exercises the implementation; it is not a formal atomicity guarantee for all filesystems and kernels, especially for 8192-byte writes or the initial growth from 4096 bytes. Invalid or oversized credentials cannot be mounted for a new member agent. Redirected or symlinked credential paths are also refused to prevent copying an unrelated host file with the server’s privileges.

The mirror does not refresh OAuth tokens. If an expiry field (or the access token's JWT expiry) is known and is within ten minutes, the owner receives one warning per account and expiry, and a member launch fails with a renewal instruction. An administrator must open an agent with that account to trigger the engine's own renewal; a CLI that does not refresh automatically may still require reauthentication. Unknown expiry formats cannot be detected by this check. Existing agents cannot be stopped from reading or copying credentials and may need restarting if they cache tokens in memory.

When the optional separate agent Unix user is enabled, it cannot read the owner's 0600 mirror in the protected data directory. In that mode the existing read-only host-file bind remains in use; atomic host replacement is not visible to running agents. Expiry checks still apply at launch, but agents must be restarted after a host-side replacement. Making the mirrors readable to that Unix user outside its sandbox would undermine that isolation and is deliberately not done.
