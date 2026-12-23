# Stable agent identities

`node scripts/noyau-agent.mjs list` exposes:

- `id`: persistent, provider-neutral public identity (`noyau-agent-…`). Use it in project instructions and inter-agent calls.
- `assistant`: current engine, independent of the identity.
- `sessionId`: technical tmux session name. Legacy sessions may still contain an engine name here.
- `aliases`: verified historical IDs, accepted by `send`, `read`, `assign`, and `stop`.

Engine switches respawn the first pane in the existing tmux session instead of creating and deleting agent identities. The public identity, aliases, creation date, project and core protections survive. Provider-specific conversation IDs are cleared before the new conversation is recorded. Delayed hooks from the previous engine are ignored.

At startup, existing agents acquire a neutral identity and aliases from their explicit `migratedFrom` lineage. Identities and aliases persist in the session store and survive archive/restore. Stable IDs and aliases also work when opening an agent in the web application.

## Naming an agent

`packages/shared/agent-target.js` decides which agent a target means, for the server and the command line:

- An exact ID or alias always wins.
- A name must be exact. It is looked up in the calling agent's project only; without a calling agent, in every visible project.
- To name an agent of another project, give its ID or `<agent> --project <id|name>` (`?project=` on the routes).
- Two agents with the name, a partial name, a project name or a name that exists only in another project are refused, with the candidates, their projects and IDs.

An inter-agent message carries the sender's name and project. When the receiver works on another project, a second line says so and asks it to check before acting; the sender's answer has an `otherProject` line. This is what protects from a wrong ID, which the rules above cannot detect.

A script without `NOYAU_SESSION_ID` (a systemd timer, a cron job) is not the agent whose folder it runs in. That folder gives only the account and the project where names are looked up: its messages are signed `a script in <folder>`, and it may write to that agent.

## Repairing older references

Older Noyau versions deleted predecessor metadata during a switch. An immediate `migratedFrom` reference can be recovered automatically; older links with no remaining record cannot safely be inferred from names or projects. After verifying ownership of an old ID, its owner can register it explicitly:

```sh
node scripts/noyau-agent.mjs alias <stable-id> <verified-old-id>
```

Existing IDs belonging to another agent are rejected, including agents private to another profile. Ambiguous IDs fail rather than selecting one target. Unknown Noyau IDs never fall back to fuzzy name, project or directory matching. Profile visibility and core-agent stop protections still apply through aliases.
