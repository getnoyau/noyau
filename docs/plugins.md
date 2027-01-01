# Noyau Plugins — Quick Start

A Noyau plugin is a normal **Git repository**. The fastest way to start is from the official template repository, test it locally with the SDK, and then publish a commit to the signed community catalogue.

Working example in this repository: `examples/plugins/hello/`. Full bridge and publishing reference: `docs/plugins-guide.md`.

## 1. Start from the template (Git repository)

1. Create your repository from **[getnoyau/noyau-plugin-template](https://github.com/getnoyau/noyau-plugin-template)** (click **Use this template** on GitHub) and clone it locally:

```sh
git clone https://github.com/<you>/noyau-plugin-hello.git
cd noyau-plugin-hello
npm install
```

2. Edit `noyau-plugin.json` (`id`, `name`, `description`, `author`; the `noyau-` prefix is reserved for official plugins) and write your logic in `server.js`:

```js
import { blocks, definePlugin } from "@getnoyau/plugin-sdk";

const getCount = async (ctx) => (await ctx.storage.get("count")) || 0;

async function bump(_args, ctx) {
  const count = (await getCount(ctx)) + 1;
  await ctx.storage.set("count", count);
  return { count };
}

export default definePlugin({
  tools: { bump },
  actions: { bump },
  routes: { "GET /count": async (_req, ctx) => ({ count: await getCount(ctx) }) },
  views: {
    home: async (_payload, ctx) => blocks.view(
      "Counter",
      blocks.stat(ctx.settings.label || "Count", String(await getCount(ctx))),
      blocks.button("Add +1", "bump"),
    ),
  },
});
```

3. Ship ready-to-run ESM JavaScript—there is no build step on install, and Noyau provides `@getnoyau/plugin-sdk` at runtime.

The SDK is on npm under the MIT licence: `npm install --save-dev @getnoyau/plugin-sdk`. The former name `@noyau/plugin-sdk` is still provided at runtime for plugins published before the rename.

### Releasing the SDK

Bump `version` in `packages/plugin-sdk/package.json`, then push a tag `plugin-sdk-v<version>` to the public repository. The `plugin-sdk.yml` workflow builds the self-contained package (`node scripts/pack-plugin-sdk.mjs --out <dir>`), refuses a tag that does not name the package version, and publishes it with npm provenance through npm trusted publishing (GitHub OIDC, no stored token). The `NPM_TOKEN` secret is only needed for the very first publish of a new package, before its trusted publisher is set on npmjs.com.

## 2. Test locally & try in Noyau

```sh
npm run validate                                       # checks noyau-plugin.json and assets
npm test                                               # runs unit tests with testPlugin()
npx noyau-plugin dev --call=tool:bump --args='{}'      # invokes a handler locally
```

To try your plugin in a running Noyau instance before publishing, open **Administration > Plugins > Install a plugin** and choose:
- **Git repository (https)**: paste your repository URL (`https://github.com/...`), or
- **Archive (.tgz)**: run `npm run pack` (`npx noyau-plugin pack`) and upload the `.tgz`.

Noyau previews the manifest and permissions without executing any plugin code until you confirm.

## 3. Publish in the community catalogue

1. Push a commit to your public Git repository and copy its full 40-character SHA.
2. Open a pull request on **[getnoyau/noyau-plugins](https://github.com/getnoyau/noyau-plugins)** adding `plugins/<id>/plugin.json` and `plugins/<id>/versions/<version>.json`.
3. CI verifies the pinned commit without executing your code, and a maintainer reviews the manifest and permissions. Once merged, `index.json` is signed with Ed25519 and your plugin appears as **Verified** in **Administration > Plugins > Install > Noyau catalogue**.

## 4. Server `ctx` & permissions

Every capability beyond `ctx.storage` and `ctx.settings` requires an explicit entry in `noyau-plugin.json`'s `permissions`:

| API | What it does | Permission |
|---|---|---|
| `ctx.profile` | `{ id, admin }` of the calling account | — |
| `ctx.storage` | Per-account JSON store (`get/set/delete/list`, 1 MB or 50 MB) | — (`storage:large`) |
| `ctx.sharedStorage` | Instance-wide JSON store across all accounts | `storage:shared` |
| `ctx.settings` / `ctx.secrets.get(k)` | Admin settings (secrets are sealed on disk) | — |
| `ctx.accountSecrets` | Per-account sealed secrets (`get/set/delete`) | `secrets:account` |
| `ctx.fetch(url, init)` | HTTPS relay (`fetch`/`net`/`dns` are blocked in worker). Reply headers kept: `content-type`, `etag`, `last-modified`, `cache-control`, `retry-after`, `www-authenticate`, `location` and any `ratelimit` header | `network:<host>` |
| `ctx.files.get(id)` / `delete(id)` | A photo or video picked in the plugin's page: `{ id, name, type, size }`, kept one hour for that account. `ctx.fetch(url, { method, headers, file: id })` streams it to a permitted host. Add `form: { name, fields }` to send it as `multipart/form-data` instead (POST by default): `name` is the file's part (`source` when left out), `fields` up to 20 text fields and 100,000 characters; names hold letters, digits and `_ . - [ ]`; Noyau names the file. A plugin that uses `form` must require the Noyau version that has it: an older one sends the raw bytes. Other binary bodies (`Uint8Array`, `ArrayBuffer`, `Blob`) are limited to 5 MB | `files:device` or `projects:files` |
| `ctx.files.fromProject({ projectId, name })` | A copy of one image or video of the project's shared files, by its `name` in `projects.files`: `{ id, name, type, size }`, then used, limited (20 MB for an image, 100 MB for a video) and kept one hour like a picked file. A name that is not listed fails with `code: "not-found"`, a file over the limit with `code: "too-large"` | `projects:files` |
| `ctx.noyau` | `notes.list/create`, `todos.list`, `projects.list`, `projects.links`, `projects.brand`, `projects.brandFile`, `projects.designBible`, `projects.designBibleImage`, `projects.files`, `projects.fileThumbnail`, `projects.data`, `comments.*`, `threads.list`, `notify` | matching `*:read/write`, `projects:comments` or `notifications` |
| `ctx.noyau.notify({ title, body, view, item, tag })` | Notifies the account. `view` opens one of the plugin's views; its page reads `item` with `noyau:item`. The same `tag` enters the feed once (`{ sent: false }` after that) | `notifications` |
| `ctx.ai.complete(...)` | Model completion billed to the calling account | `ai:complete` |
| `ctx.ai.complete({ ..., web: true })` | Same, while the model searches the web and reads public pages (no other tool, no sign-in); 5 min, 12 calls per 10 min per account | `ai:complete` + `ai:web` |
| `ctx.ai.complete({ ..., web: true, engine })` | Asks this engine first, `"codex"` or `"claude"`. Any other value, an engine that `ctx.ai.engines()` does not list, or `engine` without `web: true` fails with `code: "ai-engine"`. When it has no quota or cannot answer, the other one listed does. The reply then has `engine`, the one that answered. Without `engine`, nothing changes: Noyau chooses, and `web: true` runs on Claude | same as above |
| `ctx.ai.engines()` | Engines this Noyau can offer for `web: true`: `[{ id, label }]`, signed in, not turned off, and limited to web search | `ai:complete` |
| `ctx.web.read(url)` / `capture(...)` | Public web reader (`robots.txt` checked) / isolated browser capture | `web:read` / `web:capture` |
| `ctx.media.thumbnail` / `video` | Bounded WebP thumbnailing (square on white, or the image's own shape with `fit: "inside"`) / public video metadata | `media:thumbnail` / `media:video` |
| `ctx.noyau.projects.links({ projectId, hosts })` | Links to the given sites found in a project's folder: `{ links: [{ url, count, file }], truncated }`. Hidden, vendor and build folders are skipped. First come the profiles that the project's own account playbooks proved in a finished step, with `source: "playbook"` (`count: 0` and `file: null` when the folder does not hold them too) | `projects:links` |
| `ctx.noyau.projects.brand({ projectId })` | What a project's folder says about its brand: `{ colors: [{ value, name, uses, file, neutral }], fonts: [{ family, weights, source, uses, file }], logos: [{ file, width, height, data }], documents: [{ file, title, text }], truncated }`. Logos are WebP thumbnails as data URLs; documents are files such as `brand.md` or `style-guide.md` | `projects:brand` |
| `ctx.noyau.projects.brandFile({ projectId, file })` | The original of one image `projects.brand` lists, by its `file`: `{ file, name, type, size, data }`, `data` a base64 data URL. PNG, JPEG, WebP, GIF or SVG, 8 MB at most; any other file gives 404 | `projects:brand` |
| `ctx.noyau.projects.designBible({ projectId })` | The project's `docs/design-bible.md` and the images it cites with `![caption](path)`: `{ file, text, truncated, updatedAt, images: [{ source, type, width, height }] }`, `text` null without a file. `source` is the path as written. An image that cannot be shown has a `problem` instead of a size: `missing`, `refused` (outside the project, hidden or a link out), `too-large`, `not-an-image` or `too-many`. 60,000 characters, 60 images, 8 MB each and 96 MB in all at most | `projects:brand` |
| `ctx.noyau.projects.designBibleImage({ projectId, source, width })` | One of those images drawn as WebP, `width` px at most on its long side (64 to 2000, 480 by default): `{ source, width, height, data }`, `data` a data URL. PNG, JPEG, WebP, AVIF, GIF (first frame) or SVG, told by content; an SVG becomes pixels | `projects:brand` |
| `ctx.noyau.projects.files({ projectId, search, offset, limit })` | The images and videos of the project's shared files (its Files page), newest first: `{ files: [{ name, type, size, updatedAt, folder, tooLarge }], next, limits }`. Only the files and folders the calling account may read; types are read from the bytes (JPEG, PNG, WebP, GIF, MP4, MOV, WebM). 60 per page, 100 at most; `next` is the offset of the following page or null. Never a path, and nothing can be written | `projects:files` |
| `ctx.noyau.projects.fileThumbnail({ projectId, name })` | A small WebP of one of those images: `{ name, data }`, `data` a data URL of 480 px at most, null for a video or an unreadable image. A page gets an image of a video with `noyau:core`, op `projects.videoStill`, args `{ projectId, name }`: `{ still }`, a JPEG data URL drawn by the browser, or null | `projects:files` |
| `ctx.noyau.comments.*` | Project-scoped bridge to the core Useful comments playbook: `view`, `log` (read), and `setNetwork`, `resumeNetwork`, `setPaused`, `editCard`, `openCard`, `sendCard`, `settleCard`, `skipCard` (interactive person route only; background schedules, tools, devices and API/agent tokens are refused). Consent/risk flags (`confirmRisk`, `confirmConsent`, `confirmOwnConsent`) are stripped and any change needing new consent answers `403 consentInNoyau` (the page asks for it with `noyau:comments`, below). On an automatic network, a daily number above the advised one (3, or 1 on Reddit; 50 for own-post answers) needs the same confirmation | `projects:comments` |
| `ctx.noyau.projects.data({ projectId })` | What the project's agents or scripts wrote for this plugin in `.noyau/plugins/<plugin id>.json` at the root of the project: `{ data, updatedAt }`, or `{ data: null, updatedAt: null }` without a file. JSON, 2 MB at most, the plugin's own file only. The plugin documents the shape it expects | `projects:data` |
| `ctx.schedules.run(id)` | Trigger a declared background schedule. Without account context, unless the schedule declares `"scope": "account"`: it then runs once per account that uses the plugin, with its `ctx.storage` and secrets | `schedules` |
| `ctx.device` / `ctx.returns.state()` | Paired device caller / one-time OAuth return state | `devices` / `returns` |

### Services an agent may connect

`contributes.connections` (needs `secrets:account` and a `server`) names the route that receives a key, so an agent can ask its owner to connect the service from the project's vault:

```json
"connections": [{ "id": "zernio", "title": "Zernio", "route": "PUT /connections/zernio", "field": "key" }]
```

Noyau calls that fixed POST or PUT route with `{ "<field>": "<value>" }` after the owner's Allow. Check the key and answer 2xx only when it works: any other status or an error shows as not connected. Your answer is not shown to anyone, and the value is masked in your logs.

When the agent names a project, the body also has `"project": "<project id>"`, one the account can see: keep the key for that project only. The owner's card names the project. Without it, connect as usual. A route that cannot do this may ignore it or, better, answer 4xx so that the key is not used for every project.

### Changes an agent may ask for

`contributes.changes` (needs a `server`) names two fixed POST routes that only Noyau calls, for a plugin of the signed catalogue. Any other call of them, your own page included, gets 403.

```json
"changes": [{ "id": "accounts", "title": "Accounts", "plan": "POST /changes/accounts/plan", "apply": "POST /changes/accounts" }]
```

Noyau writes the owner's card itself, so it only calls the changes it knows. Today: `accounts` of Social (`apps/server/social-change.js`).

- `plan` gets `{ project, add, remove }`, lists of `{ network, handle }`, writes nothing and answers `{ add, remove }` in the same order, with exactly these fields:
  - added: `{ network, handle, origin, paidBy, publishesBy }`. `origin` is `service`, `comments`, `playbook`, `folder`, `agents`, `none` or `unknown`; `paidBy` a paid service or null; `publishesBy` a service, `unknown` when its list did not answer, or null.
  - removed: `{ network, handle, figuresSince, typedDays, plannedPosts, comments }`. `figuresSince` is `YYYY-MM-DD` or null.
- `apply` gets the same body and `shown`, the effect the owner read. Work it out again under your own lock: write everything at once when it is the same or less, else answer 409 `{ code: "outdated", effect }`.
- Refuse with 4xx and a `code`: `handle`, `full`, `present` (already followed) or `absent`. Your texts are not shown.

### Let an agent create the key

Add `"create": "<service>"` to a connection when Noyau knows how to create that service's key (today: `zernio`, `youtube` for a key that reads public figures, `instagram` and `facebook` for tokens that read your own accounts, `linkedin` for a token that posts on your own profile, `x` for a key that reads public data once you have bought credits from X). A `frame` page can then offer "Create it for me":

```js
await call({ type: "noyau:connect", op: "status", service: "zernio", project: "<project id>" });
await call({ type: "noyau:connect", op: "start", service: "zernio", project: "<project id>" });
// both answer { available, setup: { status, error } | null }
```

The reply of both is `{ available, setup: { status, error } | null, stored, locked? }`. `stored` is `true` when the vault of that project already holds the key of that connection's service, for a person who may use that vault; `locked: true` comes with it while the vault has to be opened first. The page never gets the key or the name of its entry. When `stored` is true, offer "Connect": the same `op: "start"` opens Noyau's window, whose first button is "Use the key in the vault", and no browser or agent is needed. A Noyau without this field leaves `stored` undefined: show nothing then.

- `service` is the connection's `id`, `project` the project the key is for. `available: false` means that this Noyau, this account or this project cannot do it: keep your key form as the way in.
- `start` needs a click in the page. It opens Noyau's own window, which names the plugin, the service and the project, and answers when the person closes it. Nothing starts before they click there.
- `status` is `working`, `vault-locked` (the key is saved, the person must unlock the vault), `connected`, `failed` (with `error`) or `cancelled`. Ask again every few seconds while it is `working` or `vault-locked`.
- An agent creates the key in the person's Chrome and stores it in the project's vault without seeing it. Noyau checks it with the service, then calls your connection's route with the key and the project. The page never receives the key. A 4xx answer with `{ "error": "..." }` shows as `failed` with that text.
- No permission is added: `secrets:account` already covers the route, and the person decides each time. An unknown service name is accepted at install and answers `available: false`, so that a plugin can name a service that a later Noyau knows.

### Ask for what only a person may give: comments

`projects:comments` never records a consent, holds a network's key or starts the playbook. The page asks, and Noyau opens its own window over it:

```js
await call({ type: "noyau:comments", op: "settings", project: "<project id>", network: "instagram", change: { ownAnswersOn: true, ownMode: "auto" } });
await call({ type: "noyau:comments", op: "connect", project: "<project id>", network: "instagram" });
await call({ type: "noyau:comments", op: "start", project: "<project id>" });
// each answers { confirmed }
```

- `change` takes `isOn`, `mode`, `dailyMax`, `ownAnswersOn`, `ownMode`, `ownDailyMax` and `account`. The account is preselected only if Noyau knows it for this project; otherwise the person types it in the window. Any other field is dropped.
- The project, network, accounts and modes shown are read from the server. A mode the network does not offer, another person's project or a member who is not the owner opens nothing.
- It needs a click in the page, and one window at a time. A request made right after a window closed waits up to 5 seconds, then needs a click made since.
- The window saves only what it shows. When only one of the two kinds (`isOn`, `mode`, `dailyMax`, or `ownAnswersOn`, `ownMode`, `ownDailyMax`) needs a consent, the other kind in `change` is not saved: save it with `ctx.noyau.comments.setNetwork` once `confirmed` is true.
- Read the settings again when `confirmed` is true. Going back to `copy` or `tap` needs no window: use `ctx.noyau.comments.setNetwork`.

## 5. Lifecycle & architecture in Noyau

1. **Stage & verify (`apps/server/plugins/package.js`, `registry.js`, `installer.js`)**: Archives, Git repos, or signed registry entries are downloaded and validated (`packages/shared/plugin-manifest.js`, no symlinks, asset byte sniffing) before any code runs.
2. **Isolate & run (`apps/server/plugins/runtime.js`, `host.mjs`)**: Each active plugin runs in its own Node worker with `--permission` (`--experimental-permission` on Node 20), read-only code access, empty `env`, locked network modules, JSON-RPC over stdio, 10 min idle stop, and 5-crash cutoff.
3. **Isolate per account (`apps/server/plugins/service.js`, `storage.js`, `capabilities.js`)**: All routes, tools, widgets, and storage calls carry the caller's `profileId` (`U2`).
4. **Render UI (`apps/web/src/plugins/views.jsx`, `frame.jsx`, `bridge.js`)**: Declarative `blocks` render natively across web, desktop, and mobile; `frame` views run in an opaque-origin `<iframe>` (`sandbox="allow-scripts allow-forms"`) talking via `postMessage`. `noyau:core` `projects.list` gives each project's `logo` as a PNG data URL of 64 px at most, or `null`: the frame cannot load Noyau's own addresses.
5. **Update & uninstall**: Upgrades highlight newly added permissions before replacing `installed/<id>/<version>/`; uninstalling wipes account secrets and optionally moves data to `.data/plugins/trash/` for 30 days. Noyau reads the catalogue once an hour, as long as "Check for new versions" is on: a waiting version puts a dot on Administration and Plugins. "Update plugins automatically" (off by default) installs it when it asks for no new permission and the plugin is not working.
