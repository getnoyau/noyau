# @getnoyau/plugin-sdk

Write and test [Noyau](https://github.com/getnoyau/noyau) plugins.

```sh
npm install --save-dev @getnoyau/plugin-sdk
```

Noyau provides this SDK to installed plugins, so it stays a development dependency.

| Export | Use |
|---|---|
| `definePlugin(definition)` | Default export of the plugin's `server` file: `tools`, `routes`, `actions`, `views`, `widgets`, `hooks`, `offline`. |
| `blocks` | Declarative blocks for views and widgets (`view`, `text`, `stat`, `list`, `button`, `form`…). Noyau renders them; plugins never send HTML. |
| `storedCollection(key)` | Offline collection with revisions and conflict detection. |
| `testPlugin(definition, options)` | Runs a plugin without Noyau: storage per account, simulated network and Noyau API, permissions checked like on the server. |
| `onItem(show)` from `@getnoyau/plugin-sdk/page` | In a frame page: receives what Noyau asks it to show, a notification's item or a voice link `{ link, params }`. Return the title of what is on screen to confirm a link. Bundle it with the page. |
| `@getnoyau/plugin-sdk/manifest` | `validateManifest`, the same check Noyau and the catalogue run. |

Command line:

```sh
npx noyau-plugin validate          # check noyau-plugin.json
npx noyau-plugin pack              # build an archive to install in Noyau
npx noyau-plugin dev --call=tool:greet --args='{"name":"Sam"}'
```

Start from [noyau-plugin-template](https://github.com/getnoyau/noyau-plugin-template). The full guide is in the Noyau repository: [docs/plugins-guide.md](https://github.com/getnoyau/noyau/blob/main/docs/plugins-guide.md).

The source lives in [getnoyau/noyau](https://github.com/getnoyau/noyau/tree/main/packages/plugin-sdk): open issues and pull requests there. Plugins written for the former `@noyau/plugin-sdk` name keep working: Noyau provides the SDK under both names.

## Licence

MIT
