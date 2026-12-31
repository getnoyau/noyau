# Vault import, export and Bitwarden pull

Project Vault > **Import & export**. Only the project owner, with the vault unlocked.

## Import

| Source | Files | Notes |
|---|---|---|
| Bitwarden / Vaultwarden | `.json` plain or "Password protected" | PBKDF2 and Argon2id KDFs. "Account restricted" exports can only be read by Bitwarden: export again. Logins, secure notes, cards, identities and SSH keys; deleted items left out. |
| KeePass, KeePassXC, KeeWeb, Strongbox | `.kdbx` (KDBX 3.1 and 4), KeePass 2 `.xml`, `.csv` | Master password and/or key file. Groups become folders, recycle bin left out, `otp` and `TimeOtp-*` become `totp`, attachments become vault files (2 MB each, 20 per entry). Argon2 memory capped at 256 MiB. |
| 1Password | `.1pux`, `.csv` | Archived items and Documents left out. Section fields kept; TOTP, e-mail and recovery/backup codes mapped. |
| Browsers and others | `.csv` | Chrome, Edge, Firefox, Safari, Proton Pass, LastPass, Dashlane: columns are matched by name. |

Flow: the file goes to the server (10 MB max), is parsed in memory and staged for 10 minutes or until the vault locks. The preview sends back labels only (name, login, URL, folder, secret names, status). Statuses:

- **New**: no entry with the same site (host of the URL, else name) and login.
- **Differs**: same site and login, other values. Default: update the existing entry (values are merged, imported ones win). "Add as new" keeps both.
- **Already here** / **Repeated in file**: same values. Unchecked by default.

Commit writes every chosen entry in one vault write.

## Export

| Format | Protection | Notes |
|---|---|---|
| Bitwarden JSON, encrypted | Export password (8+), PBKDF2-SHA256 600,000 | Same layout as Bitwarden's "Password protected" export. |
| KeePass `.kdbx` | Export password (8+), KDBX 4, Argon2id 64 MiB | Keeps attached files. |
| Bitwarden JSON / CSV, not encrypted | None | Warning, then the vault master password again or a passkey of the same profile. |

Mapping: `password`, `totp`, `email`, `recovery codes` go to their native place; other secrets become custom fields (hidden in Bitwarden, protected in KeePass).

## Bitwarden server pull (Vaultwarden)

Off by default; switch in the same tab, per vault. One-way: Noyau signs in with the e-mail, master password and authenticator code typed for this pull, reads `/api/sync`, decrypts personal and organization items in memory, then shows the usual preview. Nothing about the remote account is stored (password, tokens, keys). Only `https` addresses, no redirects, 20 s timeout.

Not supported: two-step login other than an authenticator app, bitwarden.com when it asks for a captcha, new-device e-mail verification (approve, then retry).

### Why not two-way sync

- Writing back needs the remote user key at all times, so the Bitwarden master password (or an unlocked key) would have to stay on the Noyau server. That turns a breach of Noyau into a breach of the whole Bitwarden account, including entries unrelated to the project.
- Conflict resolution between two vaults that both change, with no shared revision history for Noyau entries, would silently drop values.
- The Bitwarden API used by Vaultwarden is not a stable public contract for third-party writers.

A scheduled encrypted export was considered as the fallback, but the vault key only exists while the vault is unlocked, so a schedule could only run while someone has it open. Use the encrypted export by hand instead.

## How long a vault stays open

- 15 minutes without use, 8 hours, or until Noyau restarts. The key is only in memory.
- One password opens every vault of its owner that uses it. A vault is opened along with another only if its sealed setting says so; a vault set apart, or without the setting, waits for its own box.
- The duration and the apart setting are sealed with the master key, so editing the file cannot widen them. Known limit: someone who can write in the vault folder can put back a whole older copy of a vault file, with the older settings.
- Known limit: the vaults tried along with another one do not count towards the wrong-password limit.

## Audit and privacy

- Project vault log: `import` (format, added, updated, skipped), `export` (format, entries), `reauth-failed`, `settings`.
- Admin audit log: `vault.import` and `vault.export` with the project id and counts only.
- Unexpected errors are logged by error name only; parse errors never quote the file.
- Agents cannot reach these routes (owner only, API tokens refused).

## Interoperability checks (2026-12-08)

Run by hand against a throwaway Vaultwarden (Docker, TLS) with the official Bitwarden CLI 2026.11.1 and pykeepass, fake data only:

- `bw` logs into an account registered with Noyau's key derivation; `bw export` encrypted JSON, plain JSON and CSV import into Noyau with folders, URIs, TOTP and custom fields.
- The server pull reads the same items from Vaultwarden.
- `bw import bitwardenjson --passwordenv` reads Noyau's encrypted export.
- pykeepass opens Noyau's KDBX export (group path, TOTP, custom fields, attachment) and Noyau imports a pykeepass KDBX 4 (Argon2).
