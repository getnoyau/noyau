# Updates

Three things get updated separately: Noyau itself (server and interface), the agent engines (Claude Code, Codex, Antigravity) and the interface already open in your browser or app. This page covers each one.

## Update Noyau

On an installation made with the installer, the administrator is told about a new version (Administration > Update) and installs it in one click, or runs:

```bash
noyau update
```

The command installs the latest published release (the `vX.Y.Z` tag of the GitHub repository), and never touches the running application until the new one is ready:

1. checks: newer version, Git checkout without local changes, 1.5 GB free,
2. fetch of the tag and check of its signature, or of its commit against GitHub,
3. backup of the data folder (without large files) in `backups/`,
4. copy, `npm ci` and `npm run build` next to it, in `~/.noyau/app.next`,
5. switch (the old version stays in `~/.noyau/app.previous`), service restart and health check; on failure, automatic return to the old version.

- `noyau update --beta` also accepts pre-releases, `noyau update --main` follows the main branch (`git pull`).
- Without a service (Noyau started with `noyau start` in a terminal), the command prepares the new version, then asks you to restart Noyau yourself.
- If the application folder is not a Git repository, the command stops and asks you to reinstall with the installer.
- Check the result with `noyau version`, `noyau status` or `noyau doctor`.

Before a large update, making an archive of the data folder costs little. See [Backups](backups.md).

### From a clone or with Docker

From a manual clone:

```bash
git pull --ff-only
npm ci --include=dev && npm run build
```

Then restart the server. With Docker, `docker-compose.yml` builds the image from the clone, so update the clone and rebuild (this is also the command shown in Administration > Update):

```bash
git pull --ff-only && docker compose up -d --build
```

Data and engines live in the `noyau-data` and `noyau-home` volumes and are kept.

With npx, run `npx github:getnoyau/noyau start` again: npx picks up the latest version of the main branch.

## Update the agent engines

Engines are separate programs installed on the machine. Administrators update them in **Administration > Engines**, in the **Agent engines** card: "Claude Code, Codex and Antigravity updates. A running agent keeps the old version until it restarts."

| Button | Effect |
|---|---|
| **Update all (n)** | Updates every engine that has a new version |
| **Update** | Updates one engine with a known new version |
| **Check and update** | For an engine whose latest version cannot be checked in advance |
| **Restart idle ones** | Restarts the agents still on the old version, if they are not working |

Each row shows the installed version, the new one if available, and how many agents need a restart. The **Overview** of Administration has an **Updates** tile with the number of pending engine updates.

### Automatic engine updates

Noyau also updates engines on its own:

- it installs a new version when no agent of that engine is working,
- then restarts outdated agents one at a time, only once an agent has been free for two minutes,
- it skips agents on an active autonomous mission or with queued messages.

In a thread on an old version, a bar says the update is "applied automatically once the agent is free". **Now** restarts the agent right away; it resumes its conversation.

To turn automatic engine updates off, start the server with:

```bash
NOYAU_AUTO_ENGINE_UPDATE=0
```

## Reload the interface

After a server update, an open tab may still run the previous interface.

- A **New version ready** button with **Reload** appears. "It will apply on its own when the tab goes to the background."
- In **Settings > General**, the **Interface update** row shows the interface, server and build versions, with **Reload latest version**.

## Desktop and phone apps

The desktop app loads the interface from your Noyau server, so it gets interface updates from the server. The app itself has no built-in updater: install a newer build to update it. See [Desktop app](desktop.md). Mobile apps are covered in [Android build](android-build.md) and [iOS build](ios-build.md).

## Related pages

- [Install](install.md)
- [Configuration](configuration.md)
- [FAQ](faq.md)
