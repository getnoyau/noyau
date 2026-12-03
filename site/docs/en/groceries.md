# Groceries

Groceries (« Courses ») is a plugin of the signed catalogue, no longer a Noyau module: weekly menus, a shopping list
shared by the household and the phone app, recipes imported from a link, dated prices from public sources.
Code, permissions and development: [getnoyau/noyau-groceries](https://github.com/getnoyau/noyau-groceries).

## Install

- Administration → Plugins → Catalogue → **Courses**. Off by default on a new install.
- An install that used the former module reinstalls it from the catalogue on startup. If the catalogue does not
  answer, admins see a banner with « Reinstall ».

## Data carried over

On the plugin's first start, Noyau imports once, without overwriting anything:

| Former data | Where it goes |
| --- | --- |
| Lists, menus, pantry, personal recipes (`groceries.json`) | Each account's household, in the plugin's shared storage |
| Household accounts | Members of the shared household |
| Paired phones | Plugin devices: phones already paired keep syncing |
| Recipe imports in progress | The account's import queue |
| Price book, followed departments | Price book and the `postcodes` setting |

Files read are renamed to `.imported`; nothing is deleted.

## Compatibility

- `/api/mobile/groceries` and `/api/groceries/*` keep the same path and replies for apps already installed: they go
  through the plugin.
- `?view=groceries`, saved views and former reminders open the plugin page.
- Edits made offline in the former page and never sent are replayed once on the plugin, then the device copy is
  cleared. Until then they stay listed under « Pending changes ».

## Offline

The plugin page is declared usable offline: it has its tile on the offline home and keeps the list and the last
prices on the device. See [offline.md](offline.md).
