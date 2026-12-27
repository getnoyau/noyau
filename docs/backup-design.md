# Backup and restore: technical design

Status: reviewed by the coordinator on 2026-12-27. Covers part A of the backup and takeover spec. Continuous copy and takeover are not built here; the format only has to serve them later.

## 1. Repository format

Own format, Node only (`node:crypto`, `node:zlib`, `node:sqlite`): no binary to install on Linux, macOS or WSL. The alternative, restic, is better tested cryptography but adds a binary per platform and would still need everything in sections 3, 6 and 7.

```
<destination>/noyau-backup/<instance id>/
  repo.json                    format version, repository id, encryption, wrapped keys
  packs/<xx>/<pack id>         chunks, grouped into files of about 16 MiB
  snapshots/<utc>-<random>     the manifest of one run, written last
  lock                         one writer, with a heartbeat
```

- Files are cut into fixed 4 MiB chunks. Transcripts only grow at the end and databases change by pages, so content-defined chunking is not worth its cost.
- Packs avoid thousands of small writes on a NAS.
- Every file is written once, as `.part` then renamed. Nothing is changed in place or chmod-ed, which also suits SMB mounts.
- A manifest holds, per file: root name (`data`, `home`, `workspace`, ...), relative path, size, mtime, mode, chunk ids, category; then the included, excluded and failed lists.
- Continuous copy later: new packs plus the new snapshot are exactly the delta to send.

## 2. Encryption and recovery key

- One random 256-bit repository key. Chunks, manifests and pack indexes are AES-256-GCM, random nonce, blob type and id as associated data. Chunk ids are HMAC-SHA-256 under a derived key, so a destination cannot test whether it holds a known file.
- Recovery key: 160 random bits, shown as 8 groups of 4 characters plus a checksum group. It wraps the repository key (HKDF then AES-GCM). It is shown once and one group must be typed back before the first encrypted run.
- Scheduled runs need the repository key without a person: it is stored in `<data>/backup/key` (0600). Someone who takes the machine already has the data; the encryption protects the destination.
- A lost recovery key can be replaced from the machine (new wrap, old `repo.json` overwritten). If machine and key are both lost, the backup cannot be read, and the UI says so.
- A wrong key fails on the wrapped key's tag, before anything is read or written.

Unencrypted backups are an explicit opt-out. They leave out the vault, keys, tokens, sign-ins and password hashes (accounts restore without passwords), and any file the catalogue does not recognise. The list of MCP servers is in that group, since it is mostly credentials. Secret-named files (`.env`, keys) stay out of a repository's uncommitted changes, and in the state files kept, environment variables, headers, secret options and token-shaped strings are removed. That covers Noyau's own secrets. It cannot cover what people typed into a conversation or a file, or what they committed or stashed in Git, and the UI says that. A machine that set up an encrypted backup refuses a plain one found in its place. A version whose content is damaged is moved to `damaged/`, and nothing it used is freed for 30 days.

## 3. What each option covers

A catalogue in the server classifies every entry of the data folder. A test fails when the server writes a path the catalogue does not know.

| Category | Content | Everything | Without large files |
|---|---|---|---|
| core | settings, accounts, projects, agents, tasks, notes, memory, skills, plugins | always | always |
| conversations | Noyau history and engine folders | yes | yes |
| attachments | `uploads` | yes | under the limit |
| project files | `project-files`, project folders without Git | yes | under the limit |
| code | local commits and uncommitted changes | yes | yes, untracked files under the limit |
| secrets | vault, keys, tokens, sign-ins | encrypted only | encrypted only |
| never | caches, voice and local models, builds, logs, temp files, engine scratch, one-time secret inputs, setup code | no | no |

Limit: 100 MB per file, adjustable. Custom: one switch per category (core stays on) and the limit. The estimate walks sizes only, before anything is saved.

Per engine:

| Engine | Conversations | Sign-in (secrets) |
|---|---|---|
| Claude Code | `~/.claude` and Noyau account folders: projects, memory, settings | credential files and long-lived tokens. A macOS Keychain sign-in cannot be copied: sign in again |
| Codex | `~/.codex` and account folders: sessions, history, config | `auth.json` |
| Antigravity | `~/.gemini/antigravity-cli` brain and conversations | OAuth files |
| ACP and custom | `<data>/acp` | none |
| Others | their own folder, listed per engine | their login files |

For Claude, Codex and Antigravity, restored files and rewritten paths are covered by tests. Claude Code 2.1 and Codex have been resumed for real, through a Noyau server, on a restored machine with another home folder and a stand-in model; Antigravity is still to be checked. For the others the folder is copied and restored, and resume is not promised. Sandboxed member homes and account copies are inside the data folder. `~/.ssh` and Git credentials are not Noyau's and are left out.

Restored sign-ins are off by default in the restore dialog: two machines refreshing one OAuth token can invalidate each other.

Code: per repository and worktree, a commit of the working tree built through a temporary index (the branch, index and stash are not touched), then a `git bundle` of what no remote has, stashes included. A repository without a remote is bundled whole. Ignored files are left out, except `.env*` in encrypted backups. Git LFS objects and submodule contents are not covered and are listed.

## 4. Attachments

The home server script deletes attachments that look like secrets after 30 minutes and the others within days. Attachments are versioned like the rest, not mirrored: a mass deletion or a broken disk would otherwise empty every backup at the next run. Each one is stored as a file of its own, so it can be removed from every snapshot without rewriting anything.

- Deleted on the machine: recoverable for 30 days, then it leaves every snapshot.
- Name that says secret (`mdp`, `pass`, `pwd`, `secret`, `token`, `credential`, `sudo`): never saved.
- Sensitive (small `txt`, `json`, `csv`, `env`, `pem` or `key` files, or `key`, `api`, `wallet`, `login`... in the name): encrypted backups only, and it leaves every snapshot at the first run after its deletion.
- Excluded files are listed by name, so that "complete" stays honest.

Uploads are saved on disk as `<session>-<time>-<random>.<ext>`, so their original name is recorded at upload from now on. Older attachments are classified by extension and size only.

## Mass drop

When a category that held at least 10 files loses more than half of them between two runs, Noyau alerts and removes nothing (no pruning, no purge) until a person confirms.

## 5. Consistency while Noyau writes

- No global pause. Queued store writes are flushed, then all small state files are captured first, in seconds. Transcripts and attachments come after: they only grow, so they are never behind the state that points to them.
- Noyau's JSON is already written by rename, so each file is whole.
- `.jsonl` is cut at its last complete line. SQLite databases are copied with `VACUUM INTO`.
- A file that changes during the read is retried three times, then fails by name.

## 6. Checks, status, alerts, retention

- After each run: every new pack is read back from the destination and hashed, and every chunk of the manifest must exist. A full check runs weekly.
- `complete`, `incomplete` (with the names) or `failed`. An incomplete snapshot is kept but does not count as a good one.
- The snapshot file is written last: an interrupted run leaves the previous snapshots untouched and some orphan packs, removed later.
- A destination that is missing (unmounted disk) fails; Noyau never creates the repository on an empty mount point.
- Default schedule: daily. Alert when the last complete backup is older than twice the interval, 48 hours at least.
- Default retention: every run for 2 days, daily for 14, weekly for 8, monthly for 6. Pruning happens only after a successful check and never removes the last complete snapshot.

## 7. Restore

- All, or one project, conversation or file, with a preview (added, replaced, unchanged).
- Everything is restored into a staging folder and checked first, then applied at the next server start as one transaction (`apply.js`, `journal.js`). Each change is written to a journal before it is made and nothing is moved onto something that exists. A failure, or a journal found without its commit, undoes every change; if undoing fails the server refuses to start. Free space is checked per disk before the first change. What is replaced goes to `<data>/backup/before-restore-<time>`, kept until the person deletes it. A partial restore merges records by id. Repositories are restored first and only gain: a clone where there was none, saved commits in an existing one.
- A full restore, or the restore of a data JSON file, puts `outgoing-hold.json` in place inside the same transaction. While it exists the server publishes, sends and schedules nothing on its own (comments, automations, plugin jobs and hooks, reminders, playbooks, workflows, Telegram, push, note sync, auto pull, automatic resume). The person turns it off in the app. Noyau Connect stays on: it only carries the person's own requests, and turning it off would lock out someone restoring remotely. The banner says Connect stays on. The takeover step reuses this state.
- A backup read from another folder is outside input (`untrusted.js`): plain relative paths, engine folders only under the home folder, nothing inside `.git`, links that stay in their folder with nothing written through them, repositories in allowed folders, remotes over https, ssh or a local path, and names and hashes that cannot be read as Git options.
- The folders Claude Code and Codex trust are mapped too (`.claude.json`, `config.toml`), when sign-ins are restored. An SSH remote keeps its user name; passwords and web credentials are stripped from remote addresses.
- Checked for real on 27 December: a made-up Linux install with Claude Code and Codex conversations, an SSH remote and unpushed work, restored on macOS under another user and resumed through a Noyau server there.
- Paths are stored relative to named roots and mapped on restore. Structured path fields are rewritten (projects, sessions, Codex session metadata), Claude and Gemini project folders are renamed for the new paths. Message text is never rewritten.
- Restored agents start stopped and restored automations paused, until the person turns them on: a copy must not post or commit twice.
- Administrators only, since a backup holds every member's data.

## 8. Another Noyau as destination: staged

1. This branch: folder, external disk and mounted NAS, behind a small destination interface (put, get, list, delete).
2. Next branch: pairing. The receiving Noyau opens a short window, both screens show the same code (the commitment protocol of Wi-Fi phone pairing), then the sender gets a token limited to one repository and pins the certificate. Encryption is mandatory, so the receiver cannot read the content.
3. Step 3 of the spec reuses that pairing for continuous copy.

## Not built yet

- Pairing with another Noyau (section 8, step 2): next branch.
- "Delete from the backups too" for one attachment: the service and `POST /api/backups/forget` exist, no button yet.
- Sandboxed members' Claude project folders are restored under their old folder names when the data folder path changes.

