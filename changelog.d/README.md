# Changelog fragments

A branch never changes the version or `apps/site/changelog.mjs`. It adds one file here, and the merge queue (`docs/merge-queue.md`) turns it into the version bump and the changelog entry:

```
node scripts/changelog-fragments.mjs new --kind minor "Files: drag a folder to upload it."
```

writes `changelog.d/<branch>.json`:

```json
{ "kind": "minor", "en": ["Files: drag a folder to upload it."] }
```

- `kind`: `patch` (fix, style, docs, tooling), `minor` (backward-compatible feature), `major` (breaking behaviour, data or API).
- `en`: what changes for users, in plain English sentences, one per item. `[]` is accepted for a `patch` nobody can notice (tests, tooling).
- `title` (optional): a short headline for the entry.

English only: the release translates the entry into fr, es and de.
