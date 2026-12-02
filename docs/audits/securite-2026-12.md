# Audit sécurité avant les stores — décembre 2026

Date : 2026-12-02. Branches : `agent/securite` (depuis 0.277.0, intégrée en 0.278.0), puis `agent/securite-2` (décisions D1, D4, D5, D8, D9, D11, D12, D13).
Périmètre : authentification et sessions, autorisation multi-profils, injections (chemins, shell/git, SSRF, XSS, CSP), secrets, application mobile et relais Noyau Home, dépendances, exigences des stores.
Point de départ relu : `lts-security.md`, `contre-audit-securite.md`, `securite-client-2026-11.md`, `isolation-comptes.md`, `agent-user-isolation.md`, `wifi-pairing.md`, `playbooks.md`. Leurs corrections sont toujours en place : leurs tests passent, et le balayage des routes (ci-dessous) les recouvre. Elles ne sont pas répétées ici.

Méthode : pour chaque faille, un test qui la reproduit, puis la correction. Chaque test a été vérifié en échec sans la correction.
Toutes les vérifications ont tourné sur des serveurs isolés (`server/test-support/real-server.js`, Miniflare pour le relais), sans aucun appel à la production ni à un service externe réel.

## Corrigé

| # | Gravité | Faille | Correction | Test |
|---|---|---|---|---|
| C2 | Critique | Une clé maîtresse courte (saisie à la main) signait les cookies de session et les jetons `nya_` des agents. Un membre détient de tels jetons : il pouvait retrouver la clé hors ligne, puis devenir administrateur. Les essais de clé en Bearer n'avaient aucune limite. | `loadSigningSecret` : en dessous de 32 caractères, signature avec une clé aléatoire séparée (`.data/signing-key`, 0600). Au-delà de 20 essais faux par adresse, même la bonne clé est refusée pendant 15 minutes. | `server/signing-secret.test.js` |
| E1 | Élevé | Un lien de fichier (`/download/project-file/:grant`) restait valable après la perte de l'accès au projet (partage retiré, profil exclu). | `fileGrantStillReadable` revérifie l'accès du détenteur à chaque téléchargement. | `server/file-grant-scope.test.js` |
| E2 | Élevé | `gh` lancé par Noyau dans un dépôt de membre lisait la configuration git du dépôt (`core.hooksPath`, `core.fsmonitor`, `diff.external`…), ce qui exécutait du code sur l'hôte. La fusion d'une PR faisait en plus un checkout local. | `neutralGitEnv` (variables `GIT_CONFIG_*`) neutralise ces clés. La fusion passe `--repo`, sans checkout. | `server/git-hosting.test.js`, `server/pr-watch.test.js` |
| E3 | Élevé | Dossier des builds d'appareil (`.noyau/builds/<module>`) : le serveur y écrit l'APK/IPA et son `.meta.json` lui-même. Un lien symbolique planté par un membre lui faisait écraser un fichier hors du projet, ou lire un JSON hors du projet. | Écriture vers un nom temporaire puis `rename` (le lien est remplacé, jamais suivi). Dossier refusé (409) s'il mène hors du projet. Lecture des métadonnées en `O_NOFOLLOW`. | `server/module-service.test.js` « links planted in the builds folder » |
| E4 | Élevé | `ws` 8.21.3 : GHSA-37g9-w4hg-h9qr (épuisement mémoire par pongs). Aucune taille maximale de message sur les WebSocket. | `ws` ^8.23.1. `maxPayload` à 8 Mio pour les terminaux et 1 Mio pour la voix. `npm audit --omit=dev` : 0. | audit npm |
| M1 | Moyen | Déconnexion de l'app native : la session restait valable côté serveur, et le jeton et les cookies Noyau Home restaient sur l'appareil. | `forgetNativeSession` appelle `/api/logout`, puis `forgetNativeCredentials` efface le jeton et les cookies de cette origine. | `src/session-token.test.js` |
| M2 | Moyen | Relais : CSRF de connexion. Un site tiers pouvait poster en `text/plain` sur `/v1/auth/verify` avec `cookie: true` et ouvrir sa propre session dans le navigateur de la victime. | `readJson` exige `application/json` (sinon 415). `cookie: true` exige `Origin` = `API_ORIGIN` (sinon 403). | `relay/tests/relay.it.mjs` « pas de session cookie pour un autre site » |
| M3 | Moyen | Rebinding DNS sur GitLab, GitHub Enterprise et Jira : l'adresse était vérifiée, puis `fetch` refaisait sa propre résolution DNS. Le jeton pouvait alors partir vers le réseau local. | `guardedFetch` : la connexion part vers l'adresse vérifiée (`pinnedHttpsRequest`), et TLS vérifie toujours le nom d'hôte. | `server/git-url-guard.test.js` « guardedFetch » |
| M4 | Moyen | `SecretBox` régénérait en silence une clé abîmée (taille ≠ 32 octets) : tous les jetons Git, Jira et passerelle devenaient illisibles, et l'ancienne clé était perdue. | Erreur `SECRET_KEY_INVALID`, sans toucher au fichier. | `server/secret-box.test.js` |
| F1 | Faible | La CSP avait `connect-src 'self' ws: wss:` : un script injecté pouvait ouvrir une WebSocket vers n'importe quel hôte. | `connect-src 'self'`. | `server/csp-header.test.js` |
| F2 | Faible | `isPublicAddress` (plugins) ne bloquait pas NAT64 (`64:ff9b::/96`) ni 6to4 (`2002::/16`). | La liste de `git-url-guard.js` est réutilisée. | `server/plugin-package-address.test.js` |
| F3 | Faible | `SessionStore` : les clés venant des requêtes (`__proto__`, `constructor`) étaient résolues sur le prototype. | Objet sans prototype et `Object.hasOwn`. | `server/session-store.test.js` |
| F4 | Faible | Météo : la position était stockée et envoyée à Open-Meteo au 1/10 000 de degré (environ 10 m). | Arrondi à 0,01° (environ 1 km) avant le stockage et l'envoi. | pas de test : l'appel part vers Open-Meteo |
| F5 | Faible | `.gitignore` ne couvrait ni `.env*`, ni `*.pem`, ni `*.key`. Aucun fichier de ce type n'est suivi aujourd'hui. | Ajoutés. | — |

Garde-fou durable : `server/route-auth.test.js` lit les 736 routes d'Express lui-même. Il échoue si une route répond avant le contrôle de session sans figurer dans la liste revue, ou si une route protégée répond autre chose que 401, 403 ou 404 sans identifiants.

### Vérifié sans faille

- **Balayage GET avec le profil membre `kim`** : aucune donnée privée d'un autre profil.
- **Exécution de code hôte par un membre (aperçu, scripts)** : faux positif. `host-exec-guard.js` enveloppe ces commandes dans bwrap (`server/path-escape.test.js`). La limite déjà documentée reste : sans bwrap, pas de bac à sable.
- **Codes de connexion du relais** : comptage atomique, usage unique, plafond par adresse e-mail.
- **Le test « essais parallèles » était instable** : une requête qui trouvait le code déjà supprimé répondait 400 « expiré ». Le test compte désormais les seuls `code_invalid`.
- **Chemins, liens de fichiers, imports d'archives de plugins, XSS des SVG et téléversements** : les tests existants passent.

## Reste à faire (faible, corrigeable sans décision)

| # | Gravité | Sujet |
|---|---|---|
| F6 | Faible | Informations visibles d'un membre : `/api/config` (`workspaceRoot`), `/api/skills` (chemins globaux), `/api/ai/workers` (URL), `/api/system/hardware` et `/api/system/resources`, `/api/pairing/window`, `/api/profiles`. Aucune donnée d'un autre profil n'y figure. |
| F7 | Faible | `http-error.js` renvoie tel quel le message d'une erreur sans `statusCode`. Les erreurs système sont déjà masquées. |
| F8 | Faible | `SSH_AUTH_SOCK` arrive jusqu'aux agents administrateurs. C'est un choix voulu pour Git, à confirmer. |
| F9 | Faible | Relais : les dépendances de dev (`wrangler`, `miniflare`) tirent des versions vulnérables de `ws` et `undici`. Production : 0. À mettre à jour à la prochaine montée de `wrangler`. |
| F10 | Faible | Relais : supprimer un compte garde les lignes d'instances, sans compte, pour réserver les sous-domaines. C'est voulu. Mentionné dans `docs/store/privacy.md` depuis le lot 2. |

## Lot 2 : décisions appliquées (`agent/securite-2`)

| # | Sujet | Ce qui change | Test |
|---|---|---|---|
| D1 | CA locale | Nouvelles CA : `pathlen:0` et `nameConstraints` (critique) limitées à `localhost`, `.local`, au nom d'hôte, aux plages IPv4 privées, et aux IP et noms configurés (IP publique comprise). Les CA déjà installées restent valables telles quelles. | `server/local-tls.test.js` |
| D4 | Jetons de l'app | Plugin natif `NoyauSecureStore` : Keychain sur iOS (`AfterFirstUnlockThisDeviceOnly`), Keystore sur Android (AES-GCM, clé non exportable). Le jeton de session, le jeton Noyau Home et les cookies du canal Noyau Home quittent `localStorage` au premier lancement. Ils ne sont retirés qu'une fois écrits dans le stockage sécurisé. Un binaire sans le plugin (nouvelle UI live sur une ancienne app) garde `localStorage`. `Preferences` ne contenait aucun jeton (seulement profil, serveur et métadonnées biométriques). **Nouveau binaire nécessaire.** | `src/secure-storage.test.js` |
| D5 | Noyau Home, nouvelle clé de machine | L'empreinte présentée est affichée. Il faut retaper ses 8 premiers caractères, tels que la machine les affiche. Seule cette clé est épinglée : l'ancien geste vidait l'épinglage et acceptait la clé suivante quelle qu'elle soit. Le consentement au texte clair expire après 24 h, et les anciens consentements permanents ne comptent plus. | `test/noyau-home-trust.test.js`, `e2e/noyau-home.spec.mjs` |
| D8 | Achats intégrés | Notifications Apple : chaîne x5c vérifiée jusqu'à Apple Root CA - G3 (validité, extensions Apple, signatures). `/v1/billing/store/verify` : 30 par heure par compte, 60 par heure par IP. Essai gratuit : une fois par boîte mail (HMAC conservé après suppression du compte, migration `relay/migrations/0003_trial_claims.sql`). | `relay/tests/units.it.mjs`, `relay/tests/relay.it.mjs` |
| D9 | Contenu des notifications | Option « notifications sans contenu » (Réglages › Notifications), désactivée par défaut. La passerelle retire titre, texte et image avant APNs, FCM, Web Push et le relais. Déclarée dans `docs/store/privacy-answers.md`. | `server/profile-service.test.js`, `test/native-mobile.test.js` |
| D11 | Suppression du compte et export (Apple 5.1.1(v)) | Réglages › Mon compte : « Exporter mes données » (`GET /api/auth/account/export`, JSON construit à partir des routes que la personne lit déjà, sans secrets). La suppression d'un membre existait. Le propriétaire du serveur reçoit une explication claire, et un administrateur unique est refusé avant toute déconnexion. Noyau Home : export (`GET /v1/account/export`) et suppression dans l'app, avec une confirmation qui explique qu'un abonnement App Store ou Google Play se résilie dans le store. | `server/account-export.test.js`, `server/delete-account.test.js`, `relay/tests/relay.it.mjs`, `e2e/delete-account.spec.mjs`, `e2e/noyau-home.spec.mjs` |
| D12 | Manifeste iOS et Data safety | `PrivacyInfo.xcprivacy` déclare les données collectées. `NSSpeechRecognitionUsageDescription` est ajouté, et les textes de localisation sont corrigés. `docs/store/privacy-answers.md` est réécrit : FCM, localisation approximative et reconnaissance vocale y figurent. | `test/store-readiness.test.js` |
| D13 | Android | `network_security_config` : CA système et CA Noyau épinglée seulement, aucune CA utilisateur. `FileProvider` limité au cache. **Nouveau binaire nécessaire.** | `test/android-network-config.test.js` |

## Lot 3 : décisions appliquées (`agent/securite-3`)

| # | Sujet | Ce qui change | Test |
|---|---|---|---|
| D2 | Clé maîtresse | `scripts/noyau-rotate-key.mjs` génère une clé de 43 caractères sans l'afficher. Il l'écrit dans le coffre (`cv-secret`, nom `NOYAU_ACCESS_TOKEN`) puis dans `.data/access-token`. Il rescelle les secrets des automatisations et de OneNote, et renouvelle le tampon des téléphones biométriques et des passkeys encore valides. Enfin, il retire `signing-key`. Chaque fichier touché est copié avant dans `.data/key-rotation-<date>/` (0700). En cas d'échec, tout est restauré, coffre compris. Le script refuse de tourner si le service est actif ou si `NOYAU_TOKEN` est défini. **Non exécuté.** | `server/master-key-rotation.test.js` |
| D3 | Live UI signée | Le serveur signe la liste des fichiers (ECDSA P-256, clé `.data/ui-signing-key.pem`). L'interface embarquée épingle la clé publique. Avant tout chargement, iOS (CryptoKit) et Android vérifient la signature, puis la taille et le sha256 de chaque fichier. Sinon, l'app revient à l'interface embarquée. Un serveur sans signature laisse l'interface embarquée. API native 2. **Nouveau binaire nécessaire.** | `test/live-ui-signature.test.js` (code Java compilé et exécuté), `test/live-ui.test.js` |
| D6 | Relais, verrouillage | Les essais de code sont plafonnés par source (IP, ou /64 en IPv6) : 5 par code, 10 par heure. Un plafond global de 30 essais par code et de 60 par heure et par e-mail reste en place. Un tiers épuise ses essais sans bloquer le propriétaire. | `relay/tests/relay.it.mjs` |
| D7 | Public Suffix List | Brouillon de la PR et de l'enregistrement `_psl` dans `docs/store/psl-request.md`. **Rien n'est publié.** | — |
| D10 | Clés dans `.data` | `docs/chiffrement-disque.md` (LUKS, FileVault, BitLocker, sauvegardes chiffrées), lié depuis `docs/install.md`. Aucun code. | — |

### D2 : procédure au déploiement

1. `systemctl --user stop noyau`
2. `node scripts/noyau-rotate-key.mjs --dry-run` : vérifier les compteurs (aucun `unreadable` attendu).
3. `node scripts/noyau-rotate-key.mjs`
4. `systemctl --user start noyau`. Tout le monde se reconnecte une fois. Il faut aussi relancer les agents, car leurs jetons étaient signés par l'ancienne clé.
5. Vérifier une automatisation à webhook et la synchro OneNote, puis supprimer `.data/key-rotation-<date>/`, qui contient l'ancienne clé.

## Pour l'intégration

- `npm ci` est nécessaire : `ws` passe de 8.21.3 à 8.23.1 dans `package-lock.json`.
- Au premier démarrage avec une clé courte, Noyau écrit `.data/signing-key` et l'indique dans le journal. Effets : une déconnexion générale, et les agents à relancer (D2).
- Lot 1 : aucun écran modifié.
- Lot 2 : à appliquer au relais avant de le déployer : la migration D1 `relay/migrations/0003_trial_claims.sql`. Nouvelles routes du relais : `GET /v1/account/export`. Il faut un nouveau binaire iOS et Android pour D4 (plugin `NoyauSecureStore`) et D13. Écrans touchés : Réglages › Notifications, Réglages › Mon compte, Trouver mon instance, état du chiffrement Noyau Home. Audit UI 1280/390, sombre et clair, vert.
- Lot 3 : au déploiement du serveur, suivre la procédure D2 ci-dessus. Pour le relais (D6), un simple déploiement suffit, sans migration. D3 demande un nouveau binaire iOS et Android, en API native 2 : les anciens binaires continuent sans vérification. D7 attend le feu vert du fondateur. Aucun écran modifié.
