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

## 8. Another Noyau: pairing and continuous copy

Words used below: the **source** is the Noyau being copied; the **keeper** receives the copy. The keeper stays passive: it stores files and answers requests. It starts no agent, schedule or send from what it holds. Takeover is not built here.

### 8.1 Roles, chosen at pairing

| Role | The keeper holds | It can |
|---|---|---|
| Keeps my copy | encrypted files only | store them; it cannot open them |
| Can take over | the files and the repository key | open the copy (used by the takeover step) |

- Every pairing has a repository of its own with a new key and a new recovery key, shown once on the source and confirmed like the backup's. Unpairing or losing one machine never exposes the disk or NAS backup.
- "Can take over" needs a consent on the source that says so plainly: that machine will hold the vault, the keys and every member's data, and whoever administers it (its agents running without a sandbox included) can read them. The key leaves the source once, sealed, after that consent. The keeper shows the same statement before accepting.
- A role never changes in place: unpair, pair again.
- "Keeps my copy": no code path gives the keeper the key, so its disk and memory never hold one. A test opens its files with everything the keeper has and fails.

### 8.2 Pairing

1. The keeper's owner chooses "Receive a copy from another Noyau": a window of 5 minutes, one request. With less than 2 GB free for the copy the window does not open, and the screen says why.
2. The source's owner picks the keeper (found with `_noyau._tcp` on the same network) or types its address (VPN), and the role.
3. Same commitment protocol as Wi-Fi phone pairing (`packages/shared/wifi-pairing-protocol.js`, its own label `noyau-peer-v1`), with the source in the phone's place. The source measures the SPKI fingerprint of the certificate itself; role, both instance ids and the machine names are part of the hashed transcript.
4. Both sides compute the same 12 digits. The source's screen shows the first 6 and asks for the last 6; the keeper's shows the last 6 and asks for the first 6, both in groups of 3. No screen shows what it asks for, so nobody can confirm without looking at the other one, and each says which machine to read ("type the 6 digits shown on <name>"). Each side checks what was typed against the code it computed itself: a machine in the middle can seal its own confirmation, so each side's own check is all that protects it, hence 6 digits a side. The token leaves the keeper only after both checks passed (the keeper's own, and the source's sealed confirmation), and the repository key leaves the source only after that. A wrong half closes the window and ends the request on both sides, and both screens say that nothing was paired. The recovery-key screen says to continue only if the other machine shows no refusal.
5. After both, the keeper returns the token in the ECDH envelope. In the "can take over" role the source then sends the repository key over the pinned connection. If that fails, turning the copy on can be tried again.

A wrong entry, a refusal, a cancel after the reveal or an expiry closes the window: a new attempt needs the keeper's owner again, so a machine in the middle gets one draw per window (1 in 1,000,000 per side).

### 8.3 Token and certificate

- One token per pairing: 256 random bits, valid for one repository. The keeper stores only its SHA-256. It is accepted on `/api/peer/v1/repositories/<id>/…` and nowhere else; a session, agent or API token is refused there, and the peer token is refused everywhere else. It travels in a header, never in a URL or a log.
- Revocable from either side, at once. Keeper: the hash is deleted, the next request gets 401 and the source shows "removed on the other machine". Source: it deletes its token and key and tells the keeper when it can reach it; the stored copy stays until the keeper's owner deletes it.
- The source pins the SPKI fingerprint. The check happens on each new TLS connection before any byte of the request is written, so the token never reaches another server. Noyau reissues its own certificate with the same key, so a new address keeps the pin. Another key at a known address is most often another device on another network: nothing is sent to it, the other addresses are tried, the copy retries with its growing delay and the screen says that another machine answers there. There is no "trust anyway": a keeper whose key was really replaced is paired again.
- Local network and VPN only: the source dials private addresses only (RFC 1918, 100.64/10, ULA, link-local), and the keeper refuses other addresses, relayed requests (Noyau Connect) and proxy headers. Receiving needs Noyau's own HTTPS listening on the network; the screen says so when it does not.
- Address changes: each successful run stores the addresses the keeper gives over the pinned channel. When none of them answers as the keeper, the source tries what `_noyau._tcp` announces on the network (keepers announce unless Wi-Fi visibility is off), and the owner can type a new address for the pairing. Every candidate must present the pinned key.

### 8.4 Remote store

`Repository` takes a store instead of a folder path: `put`, `get`, `range`, `list`, `delete`, plus `move` (set a damaged version aside), `age` (its date there) and `lock`. `FolderStore` implements it as today; `PeerStore` over HTTPS.

- Objects are written once. The keeper writes `.part`, checks the announced length and SHA-256, then renames. A cut leaves nothing half-written; the next run lists what is there and sends only what is missing (16 MiB at most is sent twice). The snapshot is still written last.
- A pack whose index never arrived is an orphan, freed by the next pruning.
- The lock lives on the keeper with an expiry that the source renews, so a source that restarts waits at most 10 minutes.
- Index files never change, so the source caches them locally instead of fetching all of them at each run.
- The source keeps the SHA-256 of every object it sent, written to disk as each pack is indexed. After each run the keeper re-reads the new objects from its disk and returns their hashes; each answer is bounded (256 MiB or 10 s) and the source asks for the rest. The weekly check does it for every object, downloads any indexed object it holds no hash for, and downloads and decrypts the manifests and a random sample of the data, never everything over Wi-Fi or a VPN. A complete download and decryption happens only when a person asks. What a check finds damaged is forgotten (a pack is rewritten with its good parts), so the next run sends it again.

Layout on the keeper: `<folder>/noyau-backup/<source instance id>/`, the backup's own layout, so the existing restore screen opens it with the recovery key, on the keeper or on a disk moved elsewhere. The folder is `<data>/peers/received/<pairing>` or one the owner chooses (an external disk).

### 8.5 Limits on the keeper

Everything from the source is outside input.

| Limit | Value |
|---|---|
| Names | only `repo.json`, `packs/xx/<32 hex>`, `index/<32 hex>`, `blobs/xx/<64 hex>`, `snapshots/<name>`, `damaged/<name>`; anything else is refused before it becomes a path |
| Object size | 20 MiB; manifests 128 MiB |
| Objects | 1,000,000 per pairing |
| Requests | 4 at once and 1,200 a minute per pairing |
| Quota | chosen by the keeper's owner and changeable later; proposed: half of what is not yet promised, 5 GB at least when there is that much, 50 GB at most |
| Promised space | the unused parts of all quotas on one disk never exceed its free space less 2 GB; under 1 GB left to promise, a new pairing is refused |
| Free space | checked before accepting; 2 GB always stay free on that disk |
| Pairings | no fixed number: the space above and the rate caps are the limit |

Over quota or disk full is refused by name, and pruning still works, so the source can free space and finish.

### 8.6 What is copied, and when

- The backup's choice (everything by default), always encrypted. Engine sign-ins (Claude, Codex, Antigravity) are left out of paired copies, and the pairing screen says so: the spec keeps one sign-in per machine, and two machines refreshing one token can invalidate both. The vault and Noyau's own keys are copied.
- `<data>/peers` (tokens, keys, received copies) is never part of any backup or paired copy, so a restore cannot silently become a second writer and copies never nest.
- Soon after changes: every 2 minutes a cheap pass compares names, sizes and dates (and Git `HEAD` and status). A change starts a copy once the next pass sees nothing new, 10 minutes after the first change at the latest. Only repositories that changed are bundled again; the others keep their previous entry.
- The pass has to be unnoticeable on a laptop with many sessions and repositories: one repository at a time, child processes at low priority, a time budget per pass (what is not reached waits for the next one, in turn), and a longer interval on battery or under memory pressure. Budget 2 s per pass; every 2 minutes, every 10 on battery or with less than a tenth of the memory free, when no copy starts either.

Measured on 27 December 2026 (Apple M1, warm disk cache) on a made-up folder of 18,880 files, 80 sessions and 30 repositories: a whole pass takes 0.9 s, 0.17 s of CPU in Node and about 0.8 s in the low-priority Git children, so under 1 % of one core at one pass every 2 minutes. A cold disk or a slow machine stops at the budget and goes on next time.
- A full pass, which trusts no date, runs daily. The full check is weekly.
- Retention for a paired copy: the last 12 versions, hourly for a day, daily for 14, weekly for 8. Pruning runs once a day.
- Status is the backup's: complete, incomplete with names, failed, with the age of the last complete copy. Alert after 24 hours without one (adjustable: 1 h, 6 h, 24 h, 7 days), at most once a day, on its own timer; for an incomplete copy it says how many files are missing.
- The disk or NAS backup does not yet forget a damaged part: a known limit there.
- A paired Noyau is one more destination: the disk or NAS choice, its schedule and its status are untouched. A paired copy does not start while the disk or NAS backup runs.
- Several machines: two healthy ones receive at once (one on battery), one that failed last time beside them, and a copy that lasts over a minute gives up its place, so a slow or hanging machine holds back nobody. Never more than four at once, the memory bound. Those without a copy for the longest go first. One repository is captured by one copy at a time (its temporary refs and index are shared).
- Each pairing keeps its own key, so each copy reads, compresses and encrypts for itself: the cost grows with the number of machines (figures in the report of this step). Incremental runs read only what changed. Sharing compressed data between pairings would need a spool of unencrypted pieces on disk; not done.

### 8.7 Active machine number (for takeover)

Each pairing carries `{ instance id, epoch }`. The epoch starts at 1, is written in every manifest and sent with every write. The keeper remembers the highest it has seen for a source and refuses writes with a lower one (`superseded`). Nothing raises it in this step; takeover will, and a source that comes back late then stops writing instead of overwriting the newer history.

### 8.8 Failures

| Event | Result |
|---|---|
| Link cut, keeper restarted | the run fails by name, the last good copy stays readable, the next run finishes |
| Source restarted | same; its lock expires |
| Keeper unreachable | retried with a growing delay (2 to 30 minutes), alert at the age limit |
| Revoked, role removed | copy stops, shown on both screens, no retry |
| Another key at the address | nothing is sent, retried, said on screen |
| Keeper at a new address | found through its announce, or typed by the owner |
| Short of memory | no copy starts, the screen says why |
| Damaged part found | the run fails by name, the next one sends it again |
| Keeper full or over quota | run fails by name, previous copies kept |
| Source's key or token lost (reinstall) | pair again; the old copy opens with its recovery key |

### 8.9 Who may act

Pair, confirm, pause, unpair, delete a received copy, choose folder and quota: the owner of the installation, signed in in person. Agent tokens, API tokens, the access key, plugins and chat channels are refused. Every action is in the admin audit log, without codes, keys or tokens.

## 9. A group of machines and takeover

Status: manual takeover is built (9.1 to 9.4, 9.8, 9.9; `apps/server/peer/`). Automatic takeover and the witness (9.5, 9.6) are not: nothing changes the active machine without the owner's press.

Words: the **group** is the machines the owner paired around one Noyau. One is **active**: it runs the agents and copies to the others. The others are on **standby** and, as in section 8, do nothing from what they hold.

### 9.1 Members

| Member | Holds | Votes | Can become active |
|---|---|---|---|
| Can take over | copy and keys | yes, if chosen as voter | yes |
| Keeps my copy | encrypted copy, no key | yes, if chosen as voter | never |
| Witness | group state only, no copy | always | never |

- Each member has an identity key pair of its own (Ed25519), made at pairing, kept in `<data>/peers`, so never copied or restored: a restored or cloned machine is not a member.
- The **membership list** (names, public keys, TLS pins, addresses, role, epoch, a version number) is signed by the active and held by every member (`peers/groups.json`, with the 20 last versions so that a member that was away can follow). A member only follows a list signed by a takeover member it already knows. It changes when the owner adds or removes a pairing on the active, or takes over. Voters, and a change counting once a majority holds it, come with 9.5.
- Writes are signed by the member's identity instead of carrying today's bearer token. A keeper accepts them only from the member that is active for the current epoch. Removing a member removes its right everywhere the new list arrives.
- Each keeper's repository keeps its own key, sent sealed to every "can take over" member. That is what lets a new active continue the existing copies without sending everything again, and it means such a member can open all of them; it already holds all the data. "Keeps my copy" members get no key and cannot be named active by anything.
- Moving from section 8: the active upgrades its pairings on the owner's confirmation ("Let these machines take over"), over the pinned connections; no new code to type. A pairing made after this one, with a machine that may take over, joins the group on its own.

### 9.2 One epoch for the group

The per-pairing epoch of 8.7 becomes one number for the group. Every write and every heartbeat carries it. A member that sees a higher one takes it, stored on disk before it answers; anything carrying a lower one is refused. An active that sees a higher one stops being active before doing anything else.

### 9.3 Choosing which copy takes over

- The active numbers its copies (a counter, not a clock) and writes epoch and number in each manifest.
- The copy offered is the newest complete one: highest (epoch, number), never by a clock, shown with its age, what is missing, and which engine sign-ins that machine lacks. A newer incomplete one is shown beside it, for the owner to choose. The copy shown is the one restored, by name. Copies written under an epoch another machine led are left out.
- What was done after that copy is not there. Agents resume from the last state received; their last turn is not replayed.

### 9.4 Manual takeover (first version, the default)

The owner presses "Take over here" on a "can take over" machine. It asks the others, shows whether the active still answers and warns plainly if it does or cannot be told, then restores its copy at the next start (existing restore, previous data set aside; this machine keeps its own certificate and server settings). Should concluding it fail (a full disk, say), Noyau starts all the same with outgoing actions held and agents asleep, says why, and tries again at the next start. Only when the restore matched the copy does it take epoch + 1 and copy to the others; otherwise nothing changes and the screen says so. No majority is needed: a person decided. If the old active is alive but cut off, two machines run until they meet again; the screen says this before the press.

Two machines pressed while apart both sign the same epoch. Every member keeps the same one of the two lists: the one whose copy was newer, else a fixed order of the machines. The other machine goes on standby and compares what it holds with what it had when it took over (`peers/took.json`).

A list carries the members removed (with their pairing). A takeover from a list that predates a removal asks the others before signing, and again while active, so a removed machine is taken out as soon as one member that knows can be reached.

### 9.5 Automatic takeover (opt in, off by default)

Election rules of Raft (the consensus of etcd and Consul) without its replicated log: data travels as copies, so only "who is active, at which epoch" is agreed.

- Terms are the group epoch. A voter grants one vote per epoch, written to disk before the answer.
- **PreVote**: a candidate first asks whether it could win, without raising the epoch, so a machine that was only cut off disturbs nothing.
- **Active lease (CheckQuorum)**: the active stays active only while a majority of voters acknowledged it in the last 30 s. Heartbeat every 5 s. A voter that heard the active in the last 45 s grants no vote; candidates wait a random 45 to 60 s.
- A candidate must be a "can take over" member that no longer reaches the active and holds no older copy than another reachable candidate. A voter that holds a copy refuses a candidate whose copy is older than its own.
- **Losing the lease freezes the old active**: no schedule, send, publication or agent input, and agent processes are suspended (not killed). Time is checked on both the monotonic and the wall clock, and again after a sleep, before any outward action.

As built:

- The election is its own module without I/O (`peer/election.js`), wired by `peer/auto.js`. It reads three clocks: monotonic (stops during sleep), wall (can be set back by as much as the machine slept) and the system uptime. `test-support/election-sim.js` tries it against cuts, delays, lost messages, sleep, restarts and clock changes.
- Voters are all the members, so a "keeps my copy" machine is the third voter. A voter counts for a lease only once it holds the active's list. Turning it on needs three members that all answer and Noyau installed as a service; a list change that moves more than one voter, or leaves fewer than three, turns it off.
- A list made by an election carries the signed votes of a majority; members refuse it otherwise. Between two lists of one epoch, the owner's wins.
- A frozen machine holds every outgoing action and refuses agent input. **Its agents are stopped, not suspended**: tmux resumes a pane process that is stopped, and agent CLIs are pane processes. Conversations are kept, the turn in progress is lost. Services already started stop with a restart of Noyau.
- A voter left above the others by a vote it lost does not end the lease: the active renews its lead above that epoch by a real vote, which only a voter following that machine gives (a replaced leader cannot use it to take the lead back). A heartbeat with an older list is refused without keeping the voter waiting.
- An elected machine that cannot take over gives its epoch back to the active, which acts again.
- Restarts caused by a lost majority wait twice as long each time (1 minute, up to 1 hour; forgotten after a day). While one waits, outgoing actions stay held.
- A plain restart of the active machine holds outgoing actions until a majority answers, and stops running agents only if none answers within the lease.
- The elected machine restores its latest complete copy, restarts, signs the list and turns outgoing actions on. What was waiting to be sent stays listed for a person. Automations come back off, as after any restore.

What this guarantees, and what it does not: two elected machines never hold a lease at once. A takeover by hand holds no lease: it goes above every vote it can learn of and turns automatic mode off, and it can run beside a leased machine until they hear of each other; an elected machine then stops at once, before comparing. A side of a cut that never saw the manual list can still elect a machine at a higher epoch.

What this costs, plainly:
- With automatic takeover on, an active laptop that leaves the network **stops working** after 30 s, because it cannot know whether the others replaced it. Manual mode keeps it working.
- **Two machines cannot take over automatically**: after a cut, neither is a majority. Add a witness, or take over by hand.
- Every member votes, a laptop that sleeps included: it counts against the majority, which must be awake. Keep most of the machines of a group on.
- A lease shows what a healthy old active will do, not that it did. The epoch fences the copies. It cannot fence a third party (a Git host, a social network): a command already running when the lease ends can still finish. Exactly once cannot be promised outside Noyau.
- If a majority is lost for good, the owner takes over by hand, with the same warning as 9.4.

### 9.6 The witness

Any "keeps my copy" member votes, so a NAS or server already running Noyau is the witness: nothing more to install. A standalone witness process without Noyau is not built.

### 9.7 Why this and not the others

| Option | For | Against |
|---|---|---|
| Raft election with lease (chosen) | published and studied; majority, no extra service; the parts needed are small | needs 3 voters; a cut-off active freezes |
| Full Raft log (etcd, Consul as is) | the most proven | a service to install, or replicating data we already copy |
| Redis Sentinel | common | built around Redis; its asynchronous replication leaves a window where the old primary still writes |
| Lease on shared storage (NAS file) | simple, works with two machines | depends on locking behaving over SMB or NFS; the storage is a single point of failure |

No Redis, nothing to install. The election would be written from the Raft rules above, not invented, and tested against a simulated network (cuts, delays, reordering, sleep, restarts) checking that two machines never hold a lease at once.

JavaScript libraries, read on 27/12/2026 (npm packages, not run):

| Library | Licence, last release, size | Election alone? |
|---|---|---|
| raft-logic 0.3.14 (TiKV's raft-rs as WASM) | MIT/Apache-2.0, 01/2026, 0.9 MB, needs better-sqlite3 (native); one author, about 900 downloads a month | yes by never proposing; has PreVote and CheckQuorum (off by default); ignores an error when reloading its saved state (`index.mjs:240`) |
| @maboke123/raft-core 0.2.1 | MIT, 03/2026, 1 MB; one author, 3 releases in 9 days | whole log; PreVote, no CheckQuorum found |
| zmq-raft 0.8.0 | LGPL-3.0, 05/2026, 0.8 MB plus native ZeroMQ | whole log and its own transport; no PreVote or CheckQuorum found |
| hamok 2.7, liferaft 1.0, skiff 1.10 | MIT or Apache-2.0; 02/2025, 2018, 2016 | no PreVote or CheckQuorum found; liferaft keeps its vote in memory |

Recommendation: write the election (vote and lease only) ourselves as above. If that is refused, take raft-logic, pinned, with our own storage and the reload error fixed.

### 9.8 The old active comes back

At start it asks the other members before anything else. On learning the higher epoch it becomes standby: outgoing actions held, as after a restore, then every agent stopped, whatever its engine, before anything is compared. Nothing writes to an agent until the owner, told what happened, chooses to work there anyway, and then only a person does. Noyau Connect stays off there, since the active one holds the same identity. Each machine keeps its own instance id, certificate and server settings through a takeover. It compares its data with the copy the new active started from (the last 30 manifests are kept in `peers/history`) and copies the files changed since into `backup/apart-<date>/` (100 MB a file, 2 GB in all, never into the last 2 GB free of the disk; what is left out is listed), and lists the repositories whose branches moved, with the files left uncommitted in their working trees and touched since, set aside like the others. Nothing is merged or overwritten on its own. Then it receives copies like any standby; its first one is full. A machine that cannot reach any member at start runs as before until it does.

### 9.9 No double send

- A standby holds every outgoing action (the existing hold after a restore).
- On takeover, schedules due between the copy and the takeover are not caught up.
- Anything that was queued to send or publish, or whose outcome is unknown, is listed and waits for a person, in automatic mode too: comments ready to send, sends in progress, overdue reminders and workflow runs cut short (`peer/settle.js`).

### 9.10 Order of building

1. Group identity, signed membership, one epoch, manual takeover, old active on standby.
2. Automatic takeover by majority.
3. The witness.

The phone app learns the members' addresses from the computer it is signed in to (`GET /api/peers/members`). When that one is away or on standby it asks the other takeover members, over the certificate the list announces, and opens the one that accepts its session and says it is active, at the highest epoch (`apps/web/src/group-servers.js`). A sign-in made after the last copy is not known there: the owner signs in again. Addresses outside the private IPv4 ranges need a certificate the phone already trusts.

## Not built yet

- A standalone witness without Noyau (9.6).
- Suspending agents instead of stopping them on a frozen machine (9.5): needs agents launched under a wrapper in their pane.
- After a takeover, the recovery key of a copy made by the new active is shown to no one; the new active holds it.
- "Delete from the backups too" for one attachment: the service and `POST /api/backups/forget` exist, no button yet.
- Sandboxed members' Claude project folders are restored under their old folder names when the data folder path changes.

