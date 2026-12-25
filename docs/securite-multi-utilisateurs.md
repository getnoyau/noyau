# Sécurité multi-utilisateurs

Ce document dit ce qu'une instance Noyau partagée par plusieurs comptes garantit aujourd'hui (lot U2), ce qu'elle ne garantit pas encore, et le plan du lot U3.

## Modèle de menace

| Acteur | Ce qu'il peut tenter | Visé |
|---|---|---|
| Membre connecté (navigateur, API) | Lire, écrire, lister ou supprimer les projets, fichiers, todos, notes, mémoire, agents, terminaux et partages d'un autre compte. Il peut aussi forger des en-têtes (`X-Noyau-Profile`, `X-Noyau-Caller`), deviner des identifiants, ou utiliser `../` et des liens symboliques | Les données des autres comptes |
| Agent d'un membre | Les mêmes appels HTTP, avec son jeton ou en se faisant passer pour un autre agent | Idem, plus les outils de la machine (coffre, Chrome, inter-agents) |
| Membre ou agent | Arrêter Noyau ou les processus d'un autre compte (`kill`, `systemctl --user stop noyau`, `/api/system/resources/kill`) | Disponibilité |
| Compte désactivé, droit ou partage retiré | Continuer avec une session, un jeton ou un agent déjà lancé | Révocation |

L'administrateur est de confiance pour la machine, mais pas pour le contenu : il gère les comptes, les droits et les partages, sans pouvoir s'ouvrir le contenu d'un autre compte.

## Garanties (U2)

### Identité

- Chaque requête porte l'identité de son auteur : cookie ou jeton de connexion, jeton API `nyk_`, ou jeton d'agent `nya_`.
- `X-Noyau-Profile` n'est lu qu'avec la clé maître de la machine, et jamais avec un autre jeton.
- Chaque agent reçoit `NOYAU_AGENT_TOKEN = nya_<session>.<HMAC-SHA256(clé, session)>`. Ce jeton est lié à sa session, donc au compte propriétaire :
  - il ne vaut que pour ce compte ;
  - il ne se déplace pas vers un autre agent ;
  - il meurt à la requête suivante si l'agent est supprimé ou archivé, si le compte est désactivé ou si le droit « Agents » est retiré ;
  - il n'est lu que dans l'en-tête `Authorization`, jamais dans l'adresse (`?token=`).
- Les scripts (`noyau-agent.mjs`, `noyau-todo.mjs`, `noyau-board.mjs`, `claude-design-tool.mjs`) utilisent ce jeton en priorité.
- Un agent ne peut pas agir comme une personne :
  - le centre d'administration lui est refusé ;
  - il ne peut pas approuver un script d'installation ;
  - il ne peut pas parler au coffre au nom d'un autre agent (`X-Noyau-Caller` doit être sa propre session) ;
  - il ne peut pas régler les workers IA.

### Droits par compte

Un nouveau compte n'a aucun des droits suivants. Ils s'ouvrent dans Administration > compte > Droits.

| Droit | Ouvre |
|---|---|
| `agents` | Lancer des agents |
| `fullAccess` | Agents sans validation des commandes (yolo / accès complet) |
| `terminal` | Agent « shell », commande personnalisée ou agent ACP : tous trois lancent n'importe quel programme |
| `agentTools` | Outils inter-agents appelés par un agent (créer, lire, piloter d'autres agents, Claude Design) |
| `vault` | Coffre des projets |
| `chrome` | Chrome partagé de la machine |

- Les administrateurs ont tous les droits.
- Les comptes existants migrés gardent leurs droits, avec le badge « Agents de confiance » et l'avertissement affiché dans Administration.
- Le déploiement, les réglages serveur, les mises à jour, les workers IA et l'arrêt d'un processus par PID sont réservés aux administrateurs.
- Un droit retiré s'applique tout de suite :
  - retirer `agents` suspend les agents du compte et invalide leurs jetons ;
  - retirer `fullAccess` relance en mode supervisé les agents qui tournaient en accès complet ;
  - une demande yolo explicite sans le droit reçoit un 403 ;
  - sans le droit, le réglage par défaut « complet » d'un projet devient « supervisé » ;
  - sans le droit, un membre ne pilote pas l'agent en accès complet d'un autre, même avec un partage en écriture : il le voit en lecture seule.
- Les droits sont contrôlés par préfixe de route, avec un routage sensible à la casse et strict : `/api/Vault` ou `/api/vault/` ne mènent nulle part.

### Données

- Chaque route HTTP, websocket (terminal, voix) et MCP vérifie le propriétaire ou le partage. Un identifiant deviné ne suffit pas : ce qui n'est ni à soi ni partagé répond 404.
- Les partages se donnent en lecture ou en écriture, à des comptes ou à tous. Ils couvrent les projets, les dossiers Todo et Fichiers, les notes et les carnets.
- Un partage retiré coupe l'accès à la requête suivante, y compris pour un agent déjà lancé, puisque son jeton est revérifié à chaque appel. Un terminal ouvert est fermé par le serveur dans les deux secondes ; les droits y sont aussi revérifiés à chaque message.
- Création d'agent : seuls les champs prévus pour une personne sont lus. Remplacer un agent (`replaceId`) exige d'en être propriétaire.
- Chemins :
  - les noms de fichiers sont assainis et confinés au dossier du projet ;
  - les fichiers de projet, rapports et médias de module sont lus avec `lstat`, donc un lien symbolique n'est ni listé ni servi ;
  - l'écriture se fait en `wx`, donc jamais à travers un lien ;
  - les images du dépôt sont résolues par `realpath` des deux côtés ;
  - les fichiers sont servis depuis un descripteur ouvert en `O_NOFOLLOW`, vérifié (même inode, sous la racine) avant lecture, ce qui ferme la fenêtre entre contrôle et lecture.

### Preuves automatisées

- `apps/server/security-attack.test.js` lance le vrai serveur isolé. Les essais suivants y sont tous refusés :
  - membre B contre A : sessions, chat, fichiers, terminal websocket, saisie et suppression d'agent ;
  - usurpation par `X-Noyau-Profile` et `X-Noyau-Caller` ;
  - jetons d'agent forgés, déplacés ou orphelins ;
  - `../` encodé et liens symboliques vers la clé de la machine ;
  - `kill` d'un PID ou d'un agent d'autrui (le processus visé reste vivant) ;
  - nouveau compte sans agents, sans yolo, sans terminal, sans coffre et sans Chrome ;
  - droit retiré ou partage retiré, qui coupe l'agent en cours ;
  - cas de la revue indépendante : casse et slash final sur les routes à droits, mémoire d'un autre agent, commande libre et ACP sans droit terminal, reprise d'un agent par `replaceId`, jeton dans l'adresse ou d'un agent archivé, terminal ouvert fermé au retrait du partage.
- `apps/server/access-routes.test.js` vérifie les refus par famille de routes : projets, agents, fichiers, todo, automatisations, administration, connexion.

## Bac à sable des membres (U3, étape 1)

Les agents et terminaux d'un compte non administrateur tournent dans `bwrap` (`apps/server/sandbox.js`), sans root, dès que bwrap est utilisable (espaces de noms utilisateur autorisés). `NOYAU_SANDBOX=0` le coupe, `NOYAU_SANDBOX=1` refuse de démarrer sans lui ; par défaut (`auto`), un avertissement est écrit au démarrage s'il manque.

| Élément | Dans le bac à sable |
|---|---|
| Système | lecture seule |
| `HOME` | `.data/sandbox-homes/<compte>`, propre au membre (ni `~/.ssh`, ni `~/.claude`, ni `~/.codex`, ni les autres projets) |
| Outils (`~/.nvm`, `~/.local/bin`, binaire Claude, Codex…) | lecture seule |
| Dépôt Noyau | lecture seule ; `.data`, `.noyau-worktrees` et `.env*` masqués |
| Dossier de travail | seul dossier en écriture ; refusé s'il contient la `HOME`, Noyau ou un dossier caché de la `HOME` |
| Compte moteur choisi (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) | écriture, seulement sous les dossiers de comptes de Noyau |
| `/tmp`, `/run/user/<uid>` | vides : ni socket tmux, ni bus systemd, ni agent SSH |
| Processus | `--unshare-pid` : ceux de Noyau sont invisibles |
| Sockets abstraites (écran X11, ICE), signaux | coupées par Landlock (`apps/server/sandbox-scope.py`, noyau Linux 6.12+) : un agent ne peut pas taper dans la session graphique ; avertissement au démarrage si indisponible |
| API | jeton `NOYAU_AGENT_TOKEN` seulement ; le hook de fin de tour l'utilise pour sa propre session, et le chemin de conversation qu'il donne n'est retenu que sous le dossier de son compte Claude |

Le terminal web passe par `tmux send-keys` : les touches tmux du membre n'ouvrent pas de fenêtre hors du bac à sable.

## Isoler les agents des administrateurs

Désactivé par défaut. Réglages > Administration > Sécurité > « Isoler mes propres agents » vaut pour tous les projets ; chaque projet peut aussi choisir « Isolés » ou « Sur la machine » dans ses réglages. Le choix s'applique au prochain démarrage de chaque agent, et un badge « Isolé » s'affiche dans son en-tête. Le réglage du projet dit ce qu'il en est aujourd'hui, et la carte liste les projets qui ont leur propre choix. Sans `bwrap` utilisable (macOS compris), les deux réglages sont désactivés et disent pourquoi ; sous Windows, Noyau tourne dans WSL2 et y utilise `bwrap`. Un agent qui doit être isolé ne démarre jamais sans le bac à sable.

C'est le bac à sable décrit plus haut, avec ces différences (`apps/server/own-agent-isolation.js`) :

| Élément | Dans le bac à sable |
|---|---|
| Projet | le dossier du projet, ses worktrees et ses dossiers liés sont en écriture ; les autres projets sont masqués |
| Moteur | la connexion du compte choisi (lisible par l'agent), ses conversations dans ce dossier, `CLAUDE.md` / `AGENTS.md` et les skills en lecture seule |
| Git | commits à votre nom ; push en SSH vers les hébergeurs Git de votre `known_hosts`. Vos clés et votre ssh-agent restent dehors : un relais (`apps/server/ssh-agent-relay.js`) ne signe que pour l'utilisateur `git` sur l'un de ces hôtes, et refuse le forwarding |
| Outils de Noyau | disponibles avec le jeton de l'agent : vos tâches, vos notes et les fichiers partagés de vos projets restent accessibles |
| Autres agents | seulement ceux qui sont isolés : un agent isolé ne peut ni écrire à un agent qui tourne sur la machine, ni en créer un, ni le déplacer |

Ce qui ne marche pas à l'intérieur : Docker, `sudo`, les autres projets, `ssh` vers vos serveurs, `gh` et les dépôts privés en HTTPS, vos propres serveurs MCP et hooks, Claude in Chrome, Claude Design. Les terminaux que vous ouvrez vous-même restent sur la machine. Un dossier qui contient Noyau, ses données ou toute la `HOME` ne peut pas être isolé : choisissez « Sur la machine » pour ce projet.

Un agent isolé peut pousser vers tout dépôt où votre clé SSH a le droit d'écrire, et le réseau reste ouvert.

## Commandes du serveur dans la zone d'un membre

Le serveur lance lui-même des commandes dans les dossiers de projet : git (état, diff, instantané de chaque tour), aperçu (`npm`, `sh -c`), scripts `noyau.json`, actions de modules. Un `.git/config` (`core.fsmonitor`, `hooksPath`, filtres), un `package.json` ou un `noyau.json` écrit par l'agent d'un membre s'exécuterait sinon hors de bwrap, avec les droits de Noyau.

- `apps/server/host-exec-guard.js`, importé en premier par `index.js`, enveloppe `child_process` (`execFile`, `spawn`, `exec`, variantes synchrones).
- Toute commande dont le dossier (`cwd`, ou `git -C`) est dans une zone qu'un membre contrôle part dans son bac à sable. Ces zones sont : son brouillon, la racine d'un projet qu'il peut écrire, le dossier d'un de ses agents.
- La zone est montée en écriture, la commande démarre dans le sous-dossier visé, l'environnement est réduit (ni clé, ni jeton, ni `SSH_AUTH_SOCK`), et l'identité git par défaut est `<compte>@noyau.local`.
- Dans le bac à sable, `gh` et `git push` n'ont pas les identifiants de la machine : ils échouent.

## Campagne avant la sortie publique (28/11)

`apps/server/security-recette.test.js` attaque le vrai serveur avec un admin (alex), un membre en écriture (sam) et un membre en lecture (kim).

| Faille trouvée | Correction |
|---|---|
| Un membre pointait un projet (`rootPath`) sur le dépôt d'un autre, le dossier projets entier ou les brouillons ; un nom de projet identique à un dossier existant donnait ce dossier | Projet d'un membre : dossier neuf sous le dossier projets seulement, jamais un dossier existant ni la racine |
| `logoPath` pouvait servir n'importe quel fichier lisible (clé maître comprise), y compris par un lien symbolique | Logo : extension d'image, `realpath` confiné au projet ; un fichier illisible n'est plus renvoyé tel quel |
| SVG de logo et sorties des workers IA servis sans protection (script exécuté sur l'origine de Noyau) | CSP `sandbox` et `nosniff` ; type des sorties IA sur liste blanche |
| Fichier `.js` de projet servi comme script | `.js`, `.mjs`, `.ts`… servis en `text/plain`, `nosniff` partout |
| Brouillons partagés entre comptes, et un agent pouvait être lancé dans le brouillon ou le dossier d'un autre | Brouillons rangés par compte (`scratch/@<compte>`), dossier final de l'agent revérifié |
| Git, aperçu, scripts et modules lancés sur l'hôte dans le dépôt d'un membre (`core.fsmonitor`…) | Garde `child_process` ci-dessus |
| `PUT git/file` écrivait à travers un lien symbolique et dans `.git/` | `realpath`, `O_NOFOLLOW`, `.git` refusé |
| Une révision commençant par `-` devenait une option de `git show` (`--output=` écrivait un fichier sur l'hôte) | Révision refusée si elle commence par `-` |
| Un membre en lecture seule lançait les scripts `noyau.json` du projet | Lancer et arrêter un script exige l'écriture |
| Un jeton d'agent changeait le mot de passe ou l'e-mail de son compte (et déconnectait la personne), se créait un jeton API, une clé de passerelle, un code de runner ou une passkey, qui survivaient à sa suppression | Routes d'identité et d'identifiants réservées à une personne connectée (`person-only`) |
| Écritures par cookie depuis un autre site ou un autre port (CSRF) | `apps/server/csrf.js` : `Sec-Fetch-Site` et `Origin`, 403 `cross-site` |
| `GET /api/auth/invitation` sans limite de débit | Même limite que l'activation |
| Erreurs système (ENOENT…) renvoyées avec les chemins de la machine | Message générique ; la clé maître est masquée dans toute erreur |

Vérifié sans faille : jetons API (liste blanche par portée, pas de gestion des jetons ni des identifiants), passerelle `/v1` (clé du membre, modèles et quotas de son compte, administration réservée), runners (code de 40 bits, usage unique, 10 min, essais limités), OneNote et notifications par compte, CORS (seules les origines de l'app mobile, sans cookie), en-têtes (CSP `script-src 'self'`, `frame-ancestors 'none'`, HSTS, cookie `HttpOnly; SameSite=Strict; Secure`), Markdown des fils et notes (`skipHtml`, liens `javascript:` retirés, Mermaid `strict`), automatisations et webhooks (aucune requête sortante vers une adresse choisie par un membre), installation de plugins et de skills réservée aux admins, `Content-Disposition` des téléchargements.

## Deuxième campagne (28/11, `agent/securite-2`)

### DNS rebinding (`apps/server/host-guard.js`)

Une page externe peut faire pointer son propre nom vers l'IP de Noyau et lire ses réponses comme si elles venaient d'elle. Le navigateur envoie alors ce nom dans `Host`. Noyau ne sert plus que les noms attendus de l'instance ; le reste reçoit 421 (HTTP comme WebSocket).

| Accepté | Détail |
|---|---|
| Adresses IP | IPv4 et IPv6, avec ou sans port (locales, LAN, VPN) |
| `localhost`, `*.localhost` | |
| Nom de la machine | `nom`, `nom.local`, `nom.lan`, `nom.home` |
| `*.ts.net` | Tailscale |
| URL publique configurée | `NOYAU_PUBLIC_URL` ou Accès extérieur |
| Noms ajoutés par l'admin | Administration › Accès extérieur › Noms acceptés (`*.exemple.com` permis), sans redémarrage ; `PUT /api/exposure/hosts`, admin seulement ; ou `NOYAU_ALLOWED_HOSTS` |
| Sans `Host` | Un navigateur l'envoie toujours : l'attaque n'est pas possible sans lui |

Aperçus et scripts `noyau.json` avec `{port}` : le serveur de dev écoute un port interne sur `127.0.0.1`, et une passerelle sur le port public vérifie `Host` à chaque requête et à chaque WebSocket avant de relayer.

Limites : un script qui ignore `PORT`/`HOST` et écoute lui-même `0.0.0.0` reste exposé sur son port ; la passerelle écoute `0.0.0.0` ; un nom DNS personnel (reverse proxy, NAS) doit être ajouté par l'admin ; `/api/webhooks/` reste joignable par tout nom (appels de serveurs externes, authentifiés par leur secret). Tests : `apps/server/host-guard.test.js`, `apps/server/project-scripts.test.js`.

### Sans bwrap

- Administration › Utilisateurs affiche l'alerte « Multi-utilisateurs non isolé » avec la commande d'installation.
- Ouvrir « Agents » ou « Terminal » à un membre non admin (création, modification, réactivation, approbation, rétrogradation d'un admin) est refusé (409 `sandbox-missing`) sans `confirmUnsandboxed: true`. L'interface demande « Activer sans isolation » ; chaque confirmation est inscrite au journal (`user.unsandboxed`). Tests : `apps/server/admin-sandbox.test.js`, `e2e/admin-center.spec.mjs`.

### Sessions et connexion

- 100 sessions au plus par compte : au-delà, les plus anciennes (dernière activité) sont révoquées, connexions simultanées comprises. Avant, une boucle de connexions accumulait des sessions de 12 h ou 30 jours sans limite.
- La vérification scrypt des connexions par mot de passe passe par `crypto.scrypt` (pool libuv) : une rafale de connexions ne fige plus les autres requêtes (avant : une requête ordinaire attendait 1,8 s pendant 30 connexions simultanées).

### Dépendances

Dépendances : 8 alertes à 2 moyennes non atteignables (echarts via pptx-preview).

### Charge

`node scripts/load-soak.mjs [--minutes 10]` sur un serveur isolé (dossier temporaire, ports libres) ; version rapide dans `npm test` : `apps/server/load-light.test.js`. Mesure du 28/11, 10 min, 115 cycles (20 connexions, envoi de 20 Mo, 50 WebSocket terminal chacun) :

| Mesure | Résultat |
|---|---|
| 200 connexions (10 en parallèle) | toutes acceptées ; p50 193 ms, p95 285 ms (avant scrypt asynchrone : p50 661 ms) |
| 2 300 connexions en endurance | 0 échec ; p95 au pire 488 ms |
| Envoi de 200 Mo | 2,3 s ; pic RSS 610 Mo (fichier gardé en mémoire par multer) |
| 5 750 WebSocket terminal | toutes ouvertes ; 50 simultanées : environ 5 s pour le premier écran |
| RSS | 173 Mo au démarrage, palier autour de 300 Mo, 266 Mo au repos ; pente de la seconde moitié −1,6 Mo/min |
| Descripteurs, fils | +5 et +1 par rapport à la première vague, stables sur toute la durée |
| Sessions de sam | plafonnées à 100 |
| 30 mauvais mots de passe | 5 refus 401 puis 25 blocages 429 |

Aucune fuite mesurée. Limites : un envoi est gardé entier en mémoire (500 Mo par défaut, `MAX_UPLOAD_SIZE_MB`), plusieurs gros envois simultanés multiplient la RSS ; l'ouverture de 50 terminaux d'un coup est lente (capture tmux par connexion), sans échec.

## Troisième campagne (29/11, isolation des comptes)

| Faille | Correctif | Preuve |
|---|---|---|
| Un membre créait, modifiait ou supprimait les skills globaux et ceux des moteurs (`~/.claude/skills`…), chargés par les agents de tous les comptes. | `apps/server/skills-routes.js` : global en lecture seule, moteurs et comptes Claude réservés au profil principal, cibles de synchronisation masquées. | `apps/server/skills-routes.test.js` |
| Corbeille et dossiers de skills communs : un membre listait, restaurait ou purgeait les éléments des autres. | Corbeille filtrée sur les portées qu'il peut écrire ; dossiers réservés au profil principal. | `apps/server/skills-routes.test.js` |
| L'import de skill depuis le chat retombait sur les portées projet, compte, moteur et global, et acceptait un fichier du dossier d'envoi commun. | `apps/server/chat-skill-import.js` : membre limité à l'agent ; fichiers lus dans son propre dossier d'envoi. | `apps/server/chat-skill-import.test.js` |
| Une notification push sans destinataire partait sur les téléphones de tous les comptes. | `apps/server/push-service.js` : repli sur le profil principal seulement. | `apps/server/push-service.test.js` |
| `/api/sessions/suggest-description` donnait le nom d'un projet non visible. | Nom transmis seulement si le projet est visible. | Relecture |

Routes relues sans faille : changements Git et retour arrière (`sessionOwned`), corbeille de fichiers et suivi (écriture exigée hors GET), Coffre (propriétaire du projet), création d'agent et d'équipe (projet en écriture, dossier autorisé, appelant du même compte), flux voix et WebSocket (filtrés par compte), Obsidian (racines admin), import d'outils (admin).

## Limites connues

- **Agents de l'administrateur hors bac à sable, sauf s'ils sont isolés** (section « Isoler les agents des administrateurs »), quel que soit le moteur : ils ont les droits du compte système et peuvent lire hors de leur dossier de travail, qui est un point de départ et non une frontière. Antigravity n'offre pas de confinement des fichiers (`agy --sandbox` ne restreint que son terminal ; `--add-dir` ajoute des dossiers sans retirer les autres). Pour confiner un agent, l'isoler ou le lancer depuis un compte membre : l'Antigravity d'un membre, comme Claude et Codex, ne voit alors ni la `HOME` de la machine ni `.data` (vérifié avec le vrai `agy` dans bwrap).
- **Commandes du serveur sans bwrap** : là où bwrap manque, la garde ne peut rien envelopper ; git et les scripts du dépôt d'un membre s'exécutent alors sur l'hôte. Le dépôt de Noyau lui-même n'est jamais enveloppé.
- **Plugins et DNS rebinding** : l'adresse d'un hôte réseau déclaré par un plugin est vérifiée (pas d'adresse privée) puis résolue à nouveau par la requête. Un auteur de plugin qui contrôle ce DNS pourrait viser le réseau local ; l'installation reste réservée aux admins.
- **Réseau partagé.** L'agent d'un membre atteint les services de la machine sur `127.0.0.1` (Noyau avec son seul jeton, mais aussi Ollama ou une base locale).
- **Comptes moteurs partagés** : un membre qui utilise un compte Claude ou Codex de l'instance lit ses identifiants (étape 2 du plan).
- Dans le bac à sable, le suivi automatique des tâches et la ligne d'état Claude (clé maître) sont inactifs.
- Sans bwrap (macOS, Windows, conteneur sans espaces de noms), il n'y a pas de bac à sable : un agent de membre peut alors lire `.data` (clé maître comprise), les autres projets, `~/.claude` et `~/.codex`, ou arrêter Noyau. Le droit « Agents » reste fermé par défaut et signalé « Agents de confiance ».
- La clé maître ouvre tout. Elle reste nécessaire aux autres hooks des moteurs et aux outils d'administration.
- Le partage d'agents, de skills et de groupes, ainsi que les espaces d'équipe, n'existent pas encore.

## Plan U3

1. ~~**Bac à sable par agent** avec `bwrap`~~ : fait (section ci-dessus). Reste à monter les espaces partagés selon le droit (lecture seule ou écriture).
2. **Identifiants par membre** : comptes moteurs (Claude, Codex) dans la `HOME` du membre, jamais ceux de l'admin.
3. **Ressources** : `systemd-run --user --scope` par agent (CPU, mémoire, nombre de tâches).
4. ~~**API seulement par jeton**~~ : fait pour le hook de fin de tour ; le suivi des tâches reste à porter.
5. **Remontage à chaud** : un partage retiré démonte l'espace de l'agent lancé, ou le relance sans cet espace.
6. **Partage d'agents, de skills et de groupes**, plus des espaces d'équipe créés par l'admin, avec privé par défaut.
7. Le badge « Agents de confiance » restera tant que l'étape 2 n'est pas faite et là où bwrap manque.
