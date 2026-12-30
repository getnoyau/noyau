# Noyau Connect

Offre payante, pas encore ouverte (ouverture prévue avec les apps App Store et Google Play) : relais d'accès à distance sans VPN ni port ouvert, notifications push, app mobile. 7,50 €/mois ou 75 €/an. Nom d'interface provisoire : « Noyau Connect » (« Noyau Maison » dans `docs/business/offre.md`).

## Pièces

| Pièce | Fichiers | Rôle |
|---|---|---|
| Relais | `apps/connect/` (Cloudflare Workers, Durable Objects, D1) | API compte, appairage, Stripe, push, tunnel par instance |
| Protocole | `packages/shared/noyau-home-protocol.js` | Trames binaires, en-têtes transmis, messages signés |
| Instance | `apps/server/noyau-home.js`, `apps/server/noyau-home-routes.js` | Identité Ed25519, tunnel sortant, routes d'administration |
| Administration | `apps/web/src/noyau-home-panel.jsx` | Administration › Accès depuis l'extérieur › Noyau Connect |
| App mobile | `apps/web/src/noyau-home-finder.jsx`, `apps/web/src/mobile-setup.jsx` | « Trouver mon instance » |
| Push | `apps/server/native-push-service.js` (`relay`) | Sans clés APNs/FCM locales, envoi par le relais |

## Fonctionnement

1. **Appairage.** L'instance crée une paire Ed25519 (`<dataDir>/noyau-home/identity.json`, mode 0600) et demande un code au relais. L'administrateur scanne le QR (`/pair?code=…`), se connecte au compte par code e-mail, compare l'empreinte de la machine et confirme. L'instance récupère le résultat par une interrogation signée.
2. **Tunnel.** L'instance ouvre un WebSocket sortant `wss://relay/v1/tunnel`, signé (horodatage, nonce). Un Durable Object `InstanceTunnel` par instance multiplexe les requêtes du visiteur en flux (`REQ_HEAD`, `REQ_BODY`, `RES_HEAD`, `WS_*`) avec contrôle de crédit par flux.
3. **Requête relayée.** L'instance rejoue chaque flux sur sa propre boucle locale par des connexions qu'elle ouvre elle-même. Le serveur reconnaît une requête relayée au port de cette connexion, ou à un secret tiré à chaque démarrage que seul le tunnel ajoute (un visiteur qui abandonne ferme la connexion avant la lecture). Le secret est retiré dès la première vérification, et l'adresse distante doit être la boucle locale ; elle est alors traitée comme HTTPS, avec l'IP du visiteur (`x-forwarded-for` posé par le relais).
4. **Adresse.** `https://<sous-domaine aléatoire>.<domaine des instances>`. Le sous-domaine ne révèle ni le nom ni le compte.
5. **Push.** Si l'instance n'a pas de clés APNs/FCM, `NativePushService` envoie par le tunnel ; le relais signe pour APNs (JWT ES256) et FCM (OAuth RS256). Jetons d'appareil invalides signalés et oubliés.
6. **Abonnement.** Stripe Checkout (essai `TRIAL_DAYS`), portail client, webhooks signés et idempotents. Sans abonnement actif (période de grâce comprise), le tunnel est refusé avec le code `payment`.

## Limites par défaut (`apps/connect/wrangler.toml`)

| Variable | Défaut |
|---|---|
| `MONTHLY_TRANSFER_GB` | 50 Go/mois |
| `REQUESTS_PER_MINUTE` | 1200 |
| `MAX_STREAMS` / `MAX_CLIENT_SOCKETS` | 128 / 32 |
| `VISITOR_SHARE_PERCENT` | 75 % des trois limites ci-dessus par adresse de visiteur |
| `VISITOR_DAILY_TRANSFER_GB` | 5 Go/jour par adresse de visiteur |
| `MAX_REQUEST_MB` | 100 Mo par envoi |
| `DAILY_PUSHES` | 2000/jour |
| Message WebSocket | 1 Mo |

## Relecture de sécurité

| Menace | Parade | Test |
|---|---|---|
| Usurpation d'instance | Tunnel et interrogations signés Ed25519 par la clé de l'instance ; clé publique liée au compte à l'appairage | `relay.it.mjs` : signature forgée → 401 |
| Rejeu | Horodatage ±5 min + nonce à usage unique stocké dans le Durable Object | rejeu → 401 |
| Appairage détourné | Code court à durée limitée, empreinte affichée des deux côtés, instance déjà liée à un autre compte → 409 | 409 entre comptes |
| Isolation entre clients | Un Durable Object par instance, sous-domaine → instance par D1 ; cookies réécrits « host-only » (attribut `Domain` retiré) ; en-têtes `cf-*`, `x-nh-*`, `x-forwarded-*`, `x-noyau-home-relay` du visiteur supprimés | en-têtes retirés, cookies host-only, sous-domaine inconnu → 404 |
| En-tête secret forgé sur le réseau local | Accepté seulement depuis la boucle locale ; supprimé sinon avant toute route | `test/noyau-home.test.js` |
| Force brute du code e-mail | 5 essais puis code détruit ; limites de débit D1 par e-mail et par IP ; codes hachés avec `CODE_PEPPER` | 429 après 5 essais |
| Clé Stripe réelle | `sk_live_` refusée au démarrage | `units.it.mjs` |
| Webhook forgé | Signature Stripe vérifiée (tolérance 5 min), événements dédoublonnés | signature fausse → 400 |
| Inondation | Limites D1 par IP et par compte (codes, vérifications, appairages), requêtes/minute, flux et sockets par instance, quota mensuel | 413, 429 |
| Session volée | Jeton aléatoire haché en base, 90 jours, déconnexion et suppression du compte effacent tout | 401 après suppression |

Limites connues, à garder en tête :

- **Navigateur sans bout en bout.** Cloudflare termine TLS côté visiteur ; dans un navigateur, le Worker voit le trafic en clair. Seules les applications (mobile, ordinateur) chiffrent de bout en bout (section suivante). À dire clairement dans la politique de confidentialité.
- **Domaine des instances.** Il doit être distinct de `getnoyau.com` et inscrit sur la Public Suffix List, sinon une instance pourrait poser des cookies pour les autres. La réécriture host-only couvre le cas en attendant.
- La passkey et la limitation des essais de connexion de Noyau voient l'IP du visiteur via `x-forwarded-for` posé par le relais.

## Chiffrement de bout en bout des applications

Les applications mobile (Capacitor) et ordinateur (Electron) ouvrent un canal chiffré avec l'instance à travers le relais. Le relais transporte des octets opaques.

| Pièce | Fichier |
|---|---|
| Poignée de main, enregistrements | `packages/shared/noyau-home-e2e.js` |
| Multiplexage HTTP + WebSocket côté client, cookies | `packages/shared/noyau-home-e2e-channel.js` |
| Terminaison sur l'instance, renvoi vers Express et les WebSocket locaux | `apps/server/noyau-home-e2e.js` |
| App mobile (clés retenues, `fetch` et sockets) | `apps/web/src/noyau-home-e2e.js`, `apps/web/src/native-mobile.js`, `apps/web/src/noyau-home-e2e-status.jsx` |
| App ordinateur (gestionnaire `https`, pont IPC des sockets) | `apps/desktop/app/e2e.cjs`, `apps/web/src/desktop-e2e-socket.js` |

**Protocole** (aucun changement du relais : WebSocket visiteur ordinaire sur `/__noyau-home/e2e`, intercepté par l'instance) :

- Client → `e_c` X25519 éphémère + nonce 32 octets. Instance → `e_s` éphémère + clé publique Ed25519 + signature Ed25519 de `SHA-256(contexte ‖ hello ‖ e_s ‖ clé)`. Le client vérifie la signature et la clé retenue.
- Clés : HKDF-SHA-256 du secret X25519, sel = transcript, une clé AES-256-GCM par sens. Éphémères jetés : confidentialité persistante.
- Enregistrements : AES-256-GCM, nonce = compteur 64 bits implicite. Un enregistrement modifié, rejoué, réordonné ou renvoyé à l'envoyeur échoue au déchiffrement et ferme le canal.
- Contenu : les trames du tunnel (`REQ_*`, `RES_*`, `WS_*`, `CREDIT`), avec le même contrôle de flux.
- L'instance rejoue chaque requête vers Express en boucle locale avec `x-noyau-home-e2e: 1`. Le relais ne peut pas forger cet en-tête (`x-noyau-home-*` retiré). Seuls les en-têtes intérieurs font autorité ; les cookies du WebSocket extérieur sont ignorés.

**Clé retenue :**

| Cas | Comportement |
|---|---|
| QR de l'administration (`#nh-key=<clé>`) | Clé retenue avant la première connexion |
| Instance choisie dans « Trouver mon instance » | Première clé vue retenue (confiance au premier usage), empreinte affichée |
| Clé différente, signature fausse | Connexion bloquée ; l'utilisateur compare l'empreinte (Administration › Noyau Connect) puis « Faire confiance à la nouvelle clé » |
| Instance ancienne, canal refusé | Rien n'est envoyé en clair sans le choix explicite « Continuer sans chiffrement de bout en bout », retenu par serveur et annulé dès que le canal refonctionne |

### Modèle de menace

| Le relais (Cloudflare et son exploitant) voit | Le relais ne voit pas (applications) |
|---|---|
| IP du visiteur, sous-domaine de l'instance, heure et durée des connexions | Chemins, méthodes, en-têtes, cookies, jetons |
| Taille et rythme des enregistrements chiffrés (donc l'ordre de grandeur des échanges) | Corps des requêtes et réponses, messages WebSocket |
| Clé publique de l'instance (déjà connue à l'appairage) | Clés de session, contenu des terminaux et des fichiers |

- **Navigateur.** Une page ouverte dans un navigateur via l'adresse Noyau Connect passe par le relais en clair après TLS : le relais peut techniquement lire le trafic. L'administration le signale ; seules les applications chiffrent de bout en bout.
- **Relais malveillant.** Il peut couper, retarder ou refuser le canal (déni de service), mais pas lire ni modifier sans être détecté. Il ne peut pas se faire passer pour l'instance sans sa clé privée Ed25519 ; au premier usage sans QR, l'empreinte est à comparer.
- **Instance ancienne.** Repli visible et consenti seulement ; jamais silencieux.
- **Sous-traitant.** Cloudflare (Workers, Durable Objects, D1) héberge le relais et traite les métadonnées ci-dessus : à déclarer comme sous-traitant dans la politique de confidentialité.
- **Hors périmètre.** Appareil ou instance compromis ; analyse de trafic fine sur les tailles et les rythmes.

## Développement local (aucun compte requis)

```bash
export PATH=$HOME/.nvm/versions/node/v22.23.2/bin:$PATH
cd relay && npm ci && npm test          # Miniflare : flux complet, faux Stripe/APNs/FCM
npm run db:local && npm run dev         # relais sur http://localhost:8787, codes e-mail dans le journal
NOYAU_HOME_RELAY=http://localhost:8787 NOYAU_DATA_DIR=$(mktemp -d) PORT=5320 node apps/server/index.js   # instance jetable, depuis la racine
```

Les secrets locaux vont dans `relay/.dev.vars` (ignoré par git).

## Drapeaux de build de l'app mobile

| Drapeau | Effet |
|---|---|
| `VITE_NOYAU_HOME=1` | Affiche « Noyau Connect » (désactivé par défaut) |
| `VITE_NOYAU_HOME_RELAY` | Adresse du relais (défaut `https://relay.getnoyau.com`) |
| `VITE_NOYAU_STORE=1` | Build des stores : ni prix ni lien d'achat ou de gestion ; état « Abonnement actif/inactif » et « Supprimer mon compte Noyau Connect » (`{relais}/#delete`) |

## Mise en production : ce qui revient au fondateur

| Besoin | Où |
|---|---|
| Compte Cloudflare, offre Workers Paid (Durable Objects SQLite) | `wrangler login`, `wrangler d1 create noyau-home`, identifiant dans `wrangler.toml` |
| DNS `relay.getnoyau.com` et un domaine dédié aux instances (joker `*.`), routes du Worker | `[env.production]` de `wrangler.toml` |
| Inscription du domaine des instances sur la Public Suffix List | github.com/publicsuffix/list (délai de plusieurs semaines) |
| Stripe : produit et prix mensuel/annuel en test, point de webhook, clé `sk_test_` puis réelle au lancement | `STRIPE_PRICE_*`, `wrangler secret put STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| Apple : clé APNs `.p8`, Key ID, Team ID | `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID` (coffre-fort) |
| Firebase : projet et compte de service FCM | `FCM_SERVICE_ACCOUNT` |
| E-mail transactionnel : Resend et domaine d'envoi vérifié | `RESEND_API_KEY`, `EMAIL_FROM` |
| Poivre des codes | `wrangler secret put CODE_PEPPER` (valeur aléatoire) |
| Relecture juridique : CGV de l'abonnement, politique de confidentialité du relais, droit de rétractation | `docs/store/privacy.md` |
| Règles Apple sur les achats hors app (3.1.3) | voir `docs/store/review-notes.md` |
| Essai APNs depuis Workers sur un vrai iPhone | après la clé APNs |
