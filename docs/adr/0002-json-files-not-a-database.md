# 0002 State in JSON files with atomic writes

## Context
Noyau is self-hosted on one machine, often a laptop or a small server, by people who do not run a database. Data per instance is small (sessions, projects, tasks, notes metadata).

## Decision
Each store is a JSON file in the data folder, written through `json-file.js` (temp file, fsync, rename) and serialized per store (`session-store.js`). A damaged file is moved aside and the store falls back to its last good copy.

## Consequences
- No migration tooling or database process to install, back up or upgrade; a backup is a folder copy.
- Writes rewrite the whole file: stores must stay small, and large content (transcripts, files) stays in its own files.
- No queries across stores: services keep indexes in memory and must bound them.
