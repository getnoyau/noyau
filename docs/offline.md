# Mode hors ligne

Notes et tâches se lisent et se modifient sans réseau, dans la PWA comme dans l'app Capacitor, comme les pages des plugins qui le déclarent (Calendrier, Courses : tuile « Ouvrable sur cet appareil » de l'accueil hors ligne). Les modifications partent seules au retour du réseau. Un conflit ne perd jamais de données : les deux versions sont gardées et signalées.

## Architecture

| Pièce | Fichier | Rôle |
|---|---|---|
| Moteur | `apps/web/src/offline/sync-engine.js` | Instantanés serveur, file d'opérations ordonnée, conflits, correspondance id local → id réel. Sans dépendance au navigateur (testé sous Node). |
| Adaptateurs | `apps/web/src/offline/adapters.js` | Par collection : vue locale, rejeu vers l'API, fusion, résolution (`todos`, `notes`, `plugins`, `calendar`). |
| Fusion de texte | `apps/web/src/offline/text-merge.js` | diff3 par lignes du corps des notes, fusion des étiquettes. |
| Client | `apps/web/src/offline/offline-client.js` | Branché dans `api()` de `apps/web/src/main.jsx` : classe chaque requête, sert la vue locale hors ligne, met en file, déclenche la synchro. |
| Indicateur | `apps/web/src/offline/sync-status.jsx` | Pastille de l'en-tête (bureau et téléphone) et panneau des conflits. |
| Serveur | `GET /api/notes/offline?since=` | Paquet des notes lisibles (corps compris) pour les garder sur l'appareil, au plus toutes les 5 min. |

Stockage : IndexedDB `noyau-offline`, clés `<portée>|snap|<nom>`, `<portée>|ops`, `<portée>|conflicts`, `<portée>|meta`. La portée est le compte (et le serveur appairé dans l'app). Sans IndexedDB, mémoire de session.

## Cycle d'une modification

1. `api()` reçoit une écriture. Hors ligne, serveur injoignable, ou opérations déjà en attente sur la collection : elle va dans la file (ordre conservé). Sinon elle part, et repasse en file sur erreur réseau ou 5xx.
2. La réponse rendue à l'écran est la vue locale (file appliquée sur le dernier instantané). Une création reçoit un id `local-…`.
3. Synchro : au retour du réseau (`online`, `noyau:network-return`), au retour au premier plan, toutes les 20 s s'il reste des opérations, ou bouton « Synchroniser ». Les opérations partent une par une, dans l'ordre. Une opération ne quitte la file que confirmée ou transformée en conflit gardé.
4. Les ids `local-…` sont remplacés par les ids réels dans les chemins et corps suivants. L'événement `noyau:offline-synced` (`{ collections, ids }`) fait relire les écrans ouverts.

Saisie continue : deux modifications successives de la même cible fusionnent en une opération tant qu'elle n'est pas partie.

Ce qui ajoute quelque chose à chaque envoi (tâche, dossier, colonne, commentaire, note, action de plugin) porte un id stable dans l'en-tête `X-Noyau-Change` (`packages/shared/change-id.js`), le même du premier envoi en ligne jusqu'à « Réessayer ». Le serveur (`apps/server/http/handled-changes.js`) retient 30 jours les ids traités, par compte (5000 au plus chacun, les plus anciens sortent) et par route : un second envoi reçoit l'id créé la première fois et ne refait rien, même si l'élément a été supprimé entre-temps. Une réponse d'erreur n'est pas retenue. Si l'expéditeur coupe pendant le traitement, l'id reste pris jusqu'à la fin (10 min au plus) et le second envoi attend. Une création déjà partie n'absorbe plus de modification, même après une erreur 5xx, qui peut venir d'une passerelle : le serveur l'ignorerait avec elle.

## Règles de conflit

Jamais de « dernière écriture gagne » silencieuse. Chaque opération garde la version de base (dernière version synchronisée commune, conservée sur l'appareil) des champs qu'elle modifie. Au retour en ligne : fusion à trois voies (base, version actuelle du serveur, ma version).

- Champs (`threeWay`, `apps/web/src/offline/sync-engine.js`) : un champ que le serveur n'a pas touché passe ; un champ modifié des deux côtés est un conflit.
- Corps des notes (`mergeText`, `apps/web/src/offline/text-merge.js`) : diff3 par lignes. Les passages (lignes, paragraphes) changés d'un seul côté se combinent ; le même passage changé des deux côtés, ou deux insertions au même endroit, est un vrai conflit.
- Étiquettes (`mergeSet`) : ajouts et retraits des deux côtés appliqués, sans conflit.

| Cas | Ce qui se passe | Choix proposés |
|---|---|---|
| Tâche modifiée des deux côtés | Champs sans collision appliqués ; collision gardée | Ma version · Celle du serveur · Les deux (ma version devient une tâche à côté) |
| Tâche supprimée ailleurs, modifiée ici | Rien n'est recréé d'office | Recréer (ma version) · Accepter la suppression |
| Tâche supprimée ici, modifiée ailleurs | Rien n'est supprimé d'office | Supprimer quand même · Garder celle du serveur |
| Note modifiée des deux côtés, passages distincts (note partagée, Obsidian) | Fusion automatique, pas de conflit | — |
| Note : même passage modifié des deux côtés | L'originale reçoit mes passages non disputés et garde la version du serveur sur le passage disputé ; une copie « (version hors ligne) » garde ma version du passage | Ma version (passage remplacé, changements faits ailleurs depuis conservés, copie à la corbeille) · Celle du serveur (copie à la corbeille) · Les deux |
| Note supprimée ou plus partagée | Ma version est enregistrée dans une copie | Garder ma copie · Supprimer ma copie |
| Abonnement du calendrier modifié des deux côtés | Fusion par champ (nom, couleur, affiché) ; collision gardée | Ma version · Celle du serveur |
| Abonnement supprimé ailleurs | Gardé en conflit | Accepter la suppression |
| Enregistrement de plugin à une révision dépassée | Gardé en conflit | Ma version (écriture forcée) · Celle du serveur |
| Refus du serveur (4xx) | Gardé en conflit avec le message | Réessayer · Abandonner |

Les évènements du calendrier modifiables dans Noyau sont les tâches datées : même fusion par champ que les tâches. Les évènements iCal sont en lecture seule.

### Notes synchronisées avec Obsidian

Le moteur écrit par la même route que l'éditeur (`PATCH /api/notes/:id` avec `baseUpdatedAt`). Si Obsidian a changé le fichier pendant la coupure, la synchro du coffre (`apps/server/obsidian-sync.js`, `apps/web/src/obsidian-local.js`) l'a déjà importé dans la note : mon envoi reçoit un 409 avec la version actuelle, le moteur fusionne et renvoie le résultat une seule fois. La synchro du coffre voit alors un changement Noyau seul et réécrit le fichier une fois ; au tour suivant rien ne change, donc pas de boucle d'écritures. En cas de vrai conflit, la copie « (version hors ligne) » est une note du même carnet : elle apparaît aussi comme fichier dans le coffre.

« Supprimer » passe toujours par la corbeille (30 jours). Un conflit réglé reste 7 jours en trace.

Hors ligne non disponibles : carnets (création, partage), restauration et purge de la corbeille, pièces jointes. Message : « Disponible une fois reconnecté à Noyau. »

## Indicateur

| État | Pastille |
|---|---|
| Synchronisé | Nuage coché, discret |
| En attente | Flèche + nombre d'opérations |
| Synchronisation | Flèche qui tourne |
| Hors ligne | Nuage barré, libellé « Hors ligne » au bureau |
| Conflit | Alerte + nombre, libellé « Conflit » au bureau |

Le panneau liste les conflits avec leurs choix, puis les opérations en attente.

## API hors ligne des plugins

Un plugin déclare ce qu'il veut garder sur l'appareil dans `contributes.offline` :

```json
"contributes": {
  "views": [{ "id": "home", "title": "Bonjour", "kind": "blocks" }],
  "offline": {
    "views": ["home"],
    "actions": ["greet"],
    "collections": [{ "name": "wishes", "title": "Vœux" }]
  }
}
```

| Clé | Effet |
|---|---|
| `views` | Vues `blocks` déclarées : la dernière version lue reste affichable sans réseau. |
| `actions` | Actions mises en file hors ligne et rejouées dans l'ordre. La réponse locale est `{ result: null, offlineQueued: true }`. |
| `collections` | Stockage local par enregistrement + file de synchro, avec conflits par révision. Demande un point d'entrée `server`. |

Les actions non déclarées échouent hors ligne avec un message clair.

### Côté serveur du plugin

```js
import { definePlugin, storedCollection } from "@getnoyau/plugin-sdk";

export default definePlugin({
  offline: {
    wishes: storedCollection("wishes", { validate: ({ text }) => ({ text: String(text || "").slice(0, 280) }) }),
  },
});
```

`storedCollection(clé, { validate })` range les enregistrements dans `ctx.storage` (donc par compte) avec un numéro `rev`. Pour une source à soi, fournir `{ pull(query, ctx), push(op, ctx) }` :

- `pull` renvoie la liste des enregistrements (`{ id, rev, … }`).
- `push` reçoit `{ id, type: "put" | "delete", recordId, data, baseRev, force, at }` et renvoie `{ status: "ok", record }`, `{ status: "conflict", record }` (version actuelle) ou `{ status: "invalid", error }`.

Routes exposées par Noyau : `GET /api/plugins/<id>/offline/<collection>` (pull) et `POST` du même chemin avec `{ ops: [...] }` (push). Tester sans Noyau : `testPlugin(def).pull("wishes")` et `.push("wishes", ops)`.

### Côté page en iframe

Message `noyau:offline`, réponse `noyau:result` (même `id`) :

```js
window.parent.postMessage({ type: "noyau:offline", id: 1, op: "put", collection: "wishes", recordId: "w1", data: { text: "Du soleil" } }, "*");
```

| `op` | Résultat |
|---|---|
| `list` | Enregistrements locaux (file appliquée) |
| `get` | Un enregistrement (`recordId`) ou `null` |
| `put` | Écrit `data` sur `recordId`, mis en file |
| `delete` | Supprime `recordId`, mis en file |
| `pull` | Relit le serveur et remplace l'instantané (en ligne) |
| `status` | `{ state, online, pending, conflicts }` |

Seules les collections déclarées par le plugin sont accessibles. La page elle-même est servie par le serveur : elle s'ouvre hors ligne seulement si elle a déjà été chargée (cache du navigateur). Exemple complet : `examples/plugins/hello`.

## Tests

- `node --test apps/web/src/offline/sync-engine.test.js` : moteur, adaptateurs, conflits, rechargement de la file.
- `node --test apps/web/src/offline/sync-merge.test.js` : fusion du texte, note partagée modifiée en direct par un autre compte, fichier modifié dans Obsidian pendant la coupure (vrai `NotesService` et vraie synchro du coffre, sans boucle), tâches et abonnements du calendrier.
- `node --test test/change-id.test.js` : `api.js` réel devant le vrai middleware du serveur, réponses cachées par un proxy, second envoi, suppression entre les deux, redémarrage.
- `e2e/offline.spec.mjs` : coupure réseau simulée dans le navigateur (`context.setOffline`), modification puis synchro.
