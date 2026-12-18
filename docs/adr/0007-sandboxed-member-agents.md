# 0007 Member agents run sandboxed under a separate user

## Context
One instance can be shared by a household or a small team. Agents execute whatever the model decides; a member's agent must not read the administrator's keys or another member's files.

## Decision
On Linux, a member's agent runs in a `bwrap` sandbox with its own home folder and only its project and account folders mounted (`sandbox.js`). Agents can also run under a dedicated system user whose tmux server and runner (`apps/runner/`) execute commands on the server's behalf. Administrators may isolate their own agents too.

## Consequences
- Isolation needs Linux with user namespaces; on macOS and Windows, agent rights should go only to trusted members.
- Credentials reach a sandboxed agent through narrow mirrors, not the real files.
- Features that touch the host (Chrome, vault, files) go through server APIs that re-check the agent's rights.
