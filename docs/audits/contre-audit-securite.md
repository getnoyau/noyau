# Contre-audit de sécurité indépendant — Noyau (`0.254.0`)

Date : 2026-11-28  
Branche : `agent/secu-contre-audit` (base `main` @ `8e59d90`)  
Périmètre : contre-audit indépendant boîte blanche et vérifications automatisées sur instance isolée, dans l'hypothèse d'une exposition sur Internet et d'une instance multi-utilisateurs avec membre malveillant ou agent compromis par injection de prompt.

> Conformément aux règles de publication, ce rapport omet les vecteurs d'exploitation détaillés des failles non encore fusionnées sur `main` ; les détails complets et localisations exactes ont été transmis aux équipes correctrices (`Sécu·serveur` et `Sécu·client`).

---

## Synthèse exécutive

| Catégorie | État | Détail |
|---|---|---|
| Correctifs appliqués localement | **2** | Confinement d'un `NOYAU_DATA_DIR` externe dans `server/sandbox.js` ; blocage SSRF des dépôts Git distants dans `server/plugin-package.js` |
| Constats serveur transmis (`Sécu·serveur`) | **7 groupes** | 3 critiques, 3 élevés, 1 moyen (plusieurs sous-points) |
| Constats client / desktop / dépendances transmis (`Sécu·client`) | **4** | 1 élevé, 3 moyens |
| Domaines jugés globalement solides | Passerelle `/v1`, Coffre, WebSockets, Notes/Fichiers | Chiffrement AES-256-GCM des clés amont et secrets, contrôle d'accès par défaut sur fils/notes/projets, isolation IPC/CSP des vues `frame` et blocs |

---

## Correctifs appliqués et vérifiés sur `agent/secu-contre-audit`

1. **[Élevée — Corrigé] Confinement du dossier de données externe dans le bac à sable (`server/sandbox.js`)**
   - **Problème** : lors du contrôle d'interdiction du dossier de travail (`cwd`), l'inclusion dans `dataDir` était testée dans le sens inverse. Si `NOYAU_DATA_DIR` était configuré en dehors de la racine de Noyau, ses sous-dossiers sensibles n'étaient pas bloqués par la vérification dédiée.
   - **Correction** : ajout du test d'inclusion direct de `real` dans `data` (hors sous-dossiers autorisés `project-files/` et `scratch/`).
   - **Test automatisé** : [server/security-counter-audit.test.js](../../server/security-counter-audit.test.js).

2. **[Élevée — Corrigé] Validation SSRF à l'installation de plugins Git (`server/plugin-package.js`)**
   - **Problème** : l'installation d'un plugin par URL Git HTTPS n'empêchait pas le ciblage d'hôtes locaux/privés (IPv4/IPv6 privées, `localhost`, domaines internes, redirections HTTP vers des cibles internes).
   - **Correction** : ajout de `validateGitRemoteUrl()` réutilisant `publicIPv4` de `server/public-url-fetch.js`, refusant les identifiants dans l'URL, les hôtes locaux/privés (IPv4, IPv6 et résolution DNS) et désactivant le suivi automatique des redirections HTTP (`http.followRedirects=false`) lors du clonage.
   - **Test automatisé** : [server/security-counter-audit.test.js](../../server/security-counter-audit.test.js).

---

## Constats restants transmis pour correction coordonnée

### Périmètre serveur (`Sécu·serveur` — `agent/secu-serveur`)

| Réf. | Gravité | Domaine | Résumé du constat & remédiation attendue | Statut |
|---|---|---|---|---|
| **S-1** | **Critique** | Authentification / Jeton temporaire de fichier | Un jeton signé de téléchargement de fichier reste accepté comme authentification générale sur l'API applicative (y compris mutations et routes restreintes aux personnes), et la résolution de profil retombe par défaut sur le compte administrateur principal si le profil cible n'existe plus. **Remédiation** : cantonner ce jeton exclusivement à sa route de lecture fichier dédiée ; refuser explicitement tout `profileId` inconnu. | Transmis et reproduit |
| **S-2** | **Critique** | Lecture/écriture arbitraire & montage réseau | Un utilisateur non administrateur (ou un agent authentifié sous son compte) peut modifier sa configuration de fichier de tâches et son URI de montage réseau via la mise à jour de profil, puis lire/écrire via l'API Todo ou déclencher un montage côté hôte. **Remédiation** : réserver ces champs aux administrateurs autorisés et confiner les chemins admissibles hors des agents et jetons restreints. | Transmis et reproduit |
| **S-3** | **Critique** | Bac à sable (`bwrap`) & garde d'exécution hôte | La validation des dossiers de travail admet des liens symboliques avant résolution canonique ; le montage racine en lecture seule expose le système hors dossiers explicitement masqués ; le garde d'exécution hôte (`host-exec-guard`) ne vérifie les drapeaux de changement de dossier que sur un sous-ensemble limité d'outils. **Remédiation** : résoudre systématiquement les chemins via `realpath` au moment du contrôle d'accès et durcir le périmètre d'exécution hôte des membres. | Transmis |
| **S-4** | **Élevée** | Outils d'agent (`claude-design-tool`) | L'outil d'assistance design lance un processus IA tiers directement sur l'hôte, sans passer par `bwrap`, avec l'environnement complet du processus serveur et sans contrôle de capacité ni de répertoire autorisé. **Remédiation** : appliquer les contrôles de capacité (`fullAccess`), la validation du dossier de travail et l'isolation bac à sable/environnement minimal. | Transmis |
| **S-5** | **Élevée** | Plugins tiers (loopback, `ctx.fetch`, registre communautaire) | 1) Les appels loopback internes des plugins vers l'API Noyau utilisent le jeton maître serveur avec délégation d'en-tête de profil ; 2) la passerelle réseau `ctx.fetch` des plugins résout le DNS séparément de la requête HTTP effective (fenêtre TOCTOU de *DNS rebinding* et redirections) ; 3) l'infrastructure de registre communautaire signé et épinglé au commit documentée dans `docs/plugins.md` (lot 3) n'est pas encore en place sur `main`. **Remédiation** : utiliser un jeton restreint non maître pour les plugins, épingler l'IP résolue au socket HTTP comme dans `public-url-fetch.js`, et exiger signature + hachage de commit pour le registre officiel. | Transmis |
| **S-6** | **Élevée** | Périmètre des jetons d'agents | Certaines routes sensibles d'administration ou de persistance système (dont l'ajout de clés SSH autorisées, la gestion des plugins/automatisations, la configuration serveur/exposition et l'émission de jetons de fichiers) ne figurent pas dans la liste d'exclusion des sessions d'agents. **Remédiation** : basculer vers une liste blanche explicite des routes autorisées aux agents, ou exclure toutes les routes d'administration, de fichiers/système et de délégation. | Transmis et reproduit |
| **S-7** | **Moyenne** | CSRF, révocation WebAuthn/biométrie & CLI `gh` | 1) La liste d'origines natives contourne la vérification `Sec-Fetch-Site` même sur des ports localhost distincts, et certaines routes d'authentification/déconnexion sont montées avant le filtre CSRF ; 2) les jetons biométriques/WebAuthn omettent l'identifiant de session individuel dans `loginSessions` (empêchant la révocation par appareil) ; 3) les opérations GitHub (`gh`) sur un fil partagé héritent des identifiants `gh` de l'hôte. **Remédiation** : vérifier `Sec-Fetch-Site` et distinguer strictement les origines natives, attacher un `sessionId` à chaque session biométrique/WebAuthn et restreindre les opérations GitHub distantes. | Transmis et vérifié |

### Périmètre client / desktop / dépendances (`Sécu·client` — `agent/secu-client`)

| Réf. | Gravité | Composant | Résumé du constat & remédiation attendue | Statut |
|---|---|---|---|---|
| **C-1** | **Élevée** | Desktop Electron (`main.cjs`, `preload.cjs`) | La navigation vers le schéma `file:` est tolérée et le pont d'IPC de la page d'accueil accepte toute provenance `file:` au lieu de vérifier le chemin canonique strict de la page locale attendue. **Remédiation** : n'autoriser le chargement et l'IPC de connexion que depuis le chemin exact du fichier local prévu. | Transmis |
| **C-2** | **Moyenne** | Desktop Electron (`lib.cjs`, `main.cjs`) | Le traitement d'un lien profond de connexion vers un serveur distant bascule et charge l'origine distante sans demander de confirmation à l'utilisateur. **Remédiation** : afficher une validation explicite avant d'enregistrer ou de charger un nouveau serveur via lien profond. | Transmis |
| **C-3** | **Moyenne** | Desktop Electron (`lib.cjs`) | En cas d'erreur de certificat TLS sur les adresses locales (`localhost`, `127.0.0.1`, `::1`), la décision accepte le certificat sans épinglage ni alerte de changement. **Remédiation** : n'accepter automatiquement que l'autorité locale attendue ou appliquer l'épinglage TOFU existant. | Transmis |
| **C-4** | **Moyenne** | Dépendances npm (`package.json`) | L'audit des dépendances signale 2 vulnérabilités modérées via `pptx-preview` (dépendance transitive `echarts`, XSS). **Remédiation** : évaluer mise à jour, remplacement ou confinement strict du rendu de présentations. | Transmis |

---

## Revue par domaine du cahier des charges

1. **Escalade de privilèges membre → admin** : vérifiée comme possible via **S-1** et **S-2** ; les routes `/api/admin/*`, les changements de rôle/mot de passe directs (`PATCH /api/profiles/:id` hors champs Todo) et le contrôle par défaut des partages sont en revanche correctement protégés contre un appel membre standard authentifié par session normale.
2. **Lecture des fils / notes / fichiers / coffre d'un autre profil** : isolée efficacement dans les tests existants (`access-routes.test.js`, `security-attack.test.js`, `vault`) pour un accès direct via l'API nominale ; contournée indirectement par **S-1** (jetons de fichier) et **S-2** (chemin Todo arbitraire).
3. **Évasion du bac à sable (`bwrap`, `tmux`, variables, sockets)** :
   - Sockets abstraites et signaux isolés par Landlock (`sandbox-scope.py`) lorsqu'il est disponible ; `.env` et `.noyau-worktrees` masqués ; `TMUX` nettoyé (`--unsetenv TMUX`).
   - Faille de confinement sur `NOYAU_DATA_DIR` externe corrigée localement (`server/sandbox.js`) ; restes liés aux liens symboliques dans `directoryAllowed`, lecture racine `--ro-bind / /` et `host-exec-guard` transmis en **S-3**.
4. **Exécution de commande via un agent ou un plugin** :
   - Plugins isolés dans un processus fils Node avec `--permission`, SDK limité, blocs déclarés nettoyés par `shared/plugin-blocks.js` (y compris restriction `https://` sur les liens) et vues HTML en iframe `sandbox="allow-scripts allow-forms"` sans `allow-same-origin`.
   - Risques résiduels sur `claude-design-tool` (**S-4**), portée des sessions agents (**S-6**) et `pluginLoopback` (**S-5**).
5. **Prise de compte (réinitialisation, invitation, biométrie, sessions)** :
   - Jeton de réinitialisation/invitation à usage unique haché SHA-256 et expirant ; limitation de débit sur la connexion et ré-authentification exigée sur les opérations sensibles (mots de passe, mises à jour, configuration WebAuthn/options).
   - Points perfectibles sur la traçabilité/révocation individuelle des jetons passkey/biométriques (**S-7**) et sur l'acceptation globale d'un jeton de fichier (**S-1**).
6. **CSRF** : mécanisme sain sur `Sec-Fetch-Site` + `SameSite=Strict` pour les sessions cookies classiques, affaibli par l'exception préalable sur les origines natives et l'ordre de montage de certaines routes d'authentification (**S-7**).
7. **Passerelle de modèles (`/v1`, `gateway-*`)** : conception solide — clés clients préfixées `ny_` hachées au repos, clés amont chiffrées AES-256-GCM, suppression de secrets dans les messages d'erreur (`scrub`), limites de débit et de jetons quotidiens, accès administration réservé aux administrateurs. Aucune fuite directe observée sur le relais `/v1` lui-même lors du contre-audit.
8. **Plugins communautaires (registre GitHub : intégrité, droits)** :
   - Validation stricte des manifests (`shared/plugin-manifest.js`), refus des liens symboliques/fichiers spéciaux lors de la préparation (`server/plugin-package.js`) et consentement explicite des permissions en UI administrateur.
   - Durcissement SSRF ajouté localement sur `cloneGit` (`server/plugin-package.js`). Le modèle de registre communautaire signé et épinglé décrit dans `docs/plugins.md` (lot 3) reste à implémenter (**S-5**).

---

## Vérifications exécutées après les derniers correctifs

- `npm test` : suite complète + nouveaux tests unitaires de non-régression ([server/security-counter-audit.test.js](../../server/security-counter-audit.test.js)).
- `npm run build` : vérification de compilation du client sans erreur.
- Vérifications empiriques PoC exécutées en environnement isolé sur les ports `5380-5381` (confirmant localement **S-1**, **S-2**, **S-6**, **S-7** avant correction côté `Sécu·serveur`).
