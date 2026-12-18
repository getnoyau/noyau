# 0006 HTTP-only session cookie for the web, scoped tokens for agents and native clients

## Context
The same API serves browsers, the phone apps, the CLI and the agents themselves. Agents run arbitrary code and must not inherit a person's full rights; tokens in URLs leak through logs and history.

## Decision
Browsers authenticate with an `HttpOnly; SameSite=Strict; Secure` session cookie tied to a revocable login session (`http/auth-service.js`). Native apps and the CLI use bearer tokens. Each agent gets its own token (`nya_`) bound to its owner and scope; API keys (`nyk_`) carry a scope checked per route (`api-tokens.js`). `?token=` in URLs is refused.

## Consequences
- Script injection in the web app cannot read the session.
- Every route declares which scopes reach it; a new route is denied to API keys until listed.
- Revoking a session, key or agent token takes effect on the next request.
