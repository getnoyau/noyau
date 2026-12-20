# 0010 Agents manage catalogue plugins, and connect a service once its owner allows it

## Context
Agents were refused every plugin route. The rule protects against an agent that installs code or publishes through a plugin, but it also covered the plugins of the signed Noyau catalogue, which the owner would accept anyway, and it forced the owner to copy a key by hand from the vault to the plugin.

## Decision
- A setting per administrator, "Let my agents manage catalogue plugins" (`plugins/agent-access.js`), off by default. It covers install, update, enable and disable of plugins whose source is the signed catalogue, always at the latest release.
- Only a signed-in person changes it or decides a request (`http/signed-in-person.js`): never an agent, an API token, a plugin, a chat bridge or the machine key, which agents on the host could read.
- Agents get routes of their own under `/api/agent/plugins`. `agent-route-policy.js` still denies the plugin administration, settings, pages and actions, so no agent publishes through a plugin.
- `plugins connect` always needs a card in the conversation, whatever the setting says. One use, 30 minutes, kept in memory (`approval-queue.js`, shared with the Google tools). On Allow the server reads the vault and hands the value to the one route the plugin declares in `contributes.connections`.
- `plugins connect --project` asks for a connection of one project. The project must be one the account can see, by id or exact name; a hidden one reads as unknown. It is checked again on Allow, the card names it, and the plugin gets its id as `project`. A plugin that does not know the field connects as before.

| Action | Agent |
|---|---|
| Install, update, enable, disable a signed catalogue plugin | With the setting |
| Connect a service with a value of its own project's vault | After Allow on the card |
| Other sources, uninstall, data deletion, an update with new permissions | Person only |
| The setting, the card, plugin settings, pages and actions | Person only |

Automatic updates (`plugins/updates.js`) follow the same line: off until an administrator turns them on, signed catalogue only, never with a new permission, never while the plugin is at work.

## Consequences
- Installing accepts the permissions the plugin declares; the notification lists them. An update that asks for more is refused and the owner is told.
- The agent learns allowed, refused, failed or expired. The plugin's own answer is dropped, because it could quote the value, and the value is masked in the plugin's logs while its process lives.
- A project that protects its secrets refuses `connect` like `vault inject`: the agent asks for secret access first.
- Every action is in the audit log and notifies the owner, with the agent's name.
- A plugin without `contributes.connections` cannot be connected by an agent.
