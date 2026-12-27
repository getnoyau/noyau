# Backups

Noyau backs itself up to a folder, an external disk or a NAS mounted as a folder. Everything is included by default, and a restore brings it back on the same machine or on a new one.

## Turn it on

Open **Administration > Storage and backups**. Only the owner of the installation sees this.

1. Give the full path of an existing folder on the machine that runs Noyau. Another disk or a NAS is best: Noyau warns you when the folder is on the same disk as your data.
2. Keep **Encrypt the backup** on. Noyau shows a recovery key and asks you to type one of its groups. Keep the key somewhere else: without it, nobody can open the backup on another machine.
3. Choose how often (every day by default), how long to keep old versions, and what to include: **Everything**, **Without large files** or **Custom**.

Each run copies only what changed, then reads it back from the folder. A run is **Incomplete**, with the names, when something you chose could not be read. You get an alert when the last complete backup is too old.

## What is included

| Content | Note |
|---|---|
| Settings, accounts, projects, agents, tasks, notes, memory | Always |
| Conversations, including those Claude Code, Codex and other engines keep in your home folder | For engines other than Claude Code, Codex and Antigravity, the folder is restored but resuming is not guaranteed |
| Attachments and project files | |
| Code that was never pushed and uncommitted changes | Your project's repository is not touched |
| Vault, keys, sign-ins and `.env` files | Encrypted backups only |

Not included: SSH keys (`~/.ssh`), Git credentials, Git LFS objects, the content of submodules, sign-ins kept in the macOS Keychain, other files ignored by Git, caches, models and builds.

## Attachments

- An attachment you delete stays recoverable for 30 days, then leaves every version.
- One whose name says it is a secret (password, token, credential...) is never saved.
- One that may hold a secret (small `.txt`, `.json`, `.csv`, `.env`, `.pem` or `.key` files, or names about keys and logins) is saved in encrypted backups only, and leaves every version at the first run after you delete it.

The files left out are listed by name after each run.

## If many files disappear

When a kind of content loses more than half of its files between two runs, Noyau alerts you and removes nothing from the backups until you confirm it was expected.

## Restore

The **Restore** card lists your backups. Click one, or **Restore…**, then choose all, one project, one conversation or one file. **Preview** shows what would be added and replaced. **Restore** prepares the files; they are put in place when Noyau restarts.

A restore is applied entirely or not at all. Noyau checks the free space first; if anything fails, or the machine stops halfway, your current files are put back. If they cannot be, Noyau does not start and says what to do.

What a restore replaces is set aside, not deleted. The card shows each of these folders with its size, and you delete them when you no longer need them.

After a full restore, or the restore of a settings file, **outgoing actions are paused**: nothing is published, sent, scheduled or started on its own until you press **Turn on** at the top of the page. The machine you restored from may still be doing the same work. Noyau Connect stays on, so that you can still reach the machine. Restored agents also stay asleep and automations off.

Engine sign-ins are restored only if you ask: two machines using the same sign-in can sign each other out.

A restore only writes into your engine folders, Noyau's data and your project folders. Links that lead out of their folder, files inside `.git`, and repository addresses other than HTTPS, SSH or a local folder are left out.

To remove one attachment from every backup, choose **File** in the restore, pick it, then **Delete from backups too**.

### On a new machine

1. Install Noyau and open it.
2. In **Restore**, choose the folder that holds the backup and type the recovery key.
3. Preview, restore, restart.

Paths are adapted to the new user name and system (Linux or macOS). Repositories are cloned again from their remote, then your unpushed work is put back.

From a terminal, also when Noyau is stopped:

```bash
noyau backup status
noyau backup run
noyau backup list --from /path/to/folder
noyau backup restore --from /path/to/folder
```

The command asks for the recovery key, or reads it from `NOYAU_RECOVERY_KEY`.

## Unencrypted backups

You can turn encryption off. The backup then leaves out the vault, keys, sign-ins, password hashes, your MCP servers and secret files such as `.env`. It still contains your conversations and files, with anything secret you typed in them, and what you committed or stashed in Git. Restoring it brings accounts back without their passwords.

## Docker

The destination must be a folder mounted into the Noyau container, for example `./backups:/backups` under `volumes`.

## Related pages

- [Updates](updates.md)
- [Configuration](configuration.md)
- [Install](install.md)
