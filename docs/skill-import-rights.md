# Rights an imported skill brings

A skill can act by itself: `allowed-tools` pre-approves tools, `hooks` runs commands, `agent` picks another kind of subagent, ``!`command` `` runs before the model reads the skill, and Codex installs the MCP servers named in `agents/openai.yaml`. `apps/server/skill-import-rights.js` finds these, with the reader the system import uses (`apps/server/systems/skill-safety.js`).

| Way in | A skill that brings rights |
|---|---|
| Zip, folder | Nothing is installed; the request answers `409` with `code: "skill-rights"` and the list. Sent again with `rights: "remove"` or `"keep"`. |
| Tool import | Same, and nothing of the selection is imported until answered. |
| Chat | Installed without them, and the message says so. |

- Only a signed-in person can answer `keep`: an agent, an API token or the machine key gets `403`.
- A skill without rights is installed byte for byte, whatever other keys its front matter has.
- Front matter that cannot be read safely is never kept: it is replaced by the name and description.
- Hidden files (`.claude/`, `.mcp.json`…) are left out and listed.
- Not concerned: skills written or edited in Noyau, already installed, or from the signed catalogue.
