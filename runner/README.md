# Runner Noyau

Partage des services d'une machine (Blender, Unity, Ollama, llama-server, opencode serve…) avec Noyau, par **une seule connexion sortante** vers le port HTTPS de Noyau. Aucun port n'est ouvert sur la machine du runner.

## Installation

Noyau, page Runners, donne la commande complète avec le code d'appairage (valable 10 min, usage unique).

| Système | Commande | Démarrage automatique |
|---|---|---|
| Linux, macOS | `curl -fsSL --pinnedpubkey 'sha256//…' -k https://noyau:4243/api/runners/install.sh \| sh -s -- ABCD-EFGH` | systemd utilisateur (`linger`) ou système si root ; launchd `~/Library/LaunchAgents/dev.noyau.runner.plist` |
| Windows (PowerShell) | `curl.exe -fsSL --pinnedpubkey '…' -k https://noyau:4243/api/runners/install.ps1 -o "$env:TEMP\noyau-runner.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\noyau-runner.ps1" ABCD-EFGH` | tâche planifiée « Noyau Runner » à l'ouverture de session, sans fenêtre |

- Node.js 18+ requis, aucune dépendance npm.
- Configuration (mode 600) : `~/.config/noyau-runner/config.json`, `~/Library/Application Support/noyau-runner/config.json`, `%APPDATA%\noyau-runner\config.json`.
- macOS et Windows passent par `supervise`, qui relance `run` après une panne ou une mise à jour et s'arrête après une révocation ; systemd fait de même avec `RestartPreventExitStatus=78`.

## Partager

```sh
node noyau-runner.mjs share tcp ollama 127.0.0.1:11434 --protocol http --app ollama
node noyau-runner.mjs share mcp unity --app unity -- unity-mcp --stdio
node noyau-runner.mjs list
node noyau-runner.mjs unshare blender
node noyau-runner.mjs auto-update on    # mises à jour signées par la clé de release, désactivées par défaut
```

## Côté Noyau

| Ressource | Ce que voient les agents |
|---|---|
| `tcp` | port `127.0.0.1:<port>` sur la machine de Noyau ; première ligne `<clé>\n` avant les données |
| `tcp` + `--protocol http` | même port ; en-tête `Authorization: Bearer <clé>` ou `X-Noyau-Key` (Ollama, llama-server, LM Studio, opencode serve) |
| `mcp-stdio` | outils `<ressource>__<outil>` ajoutés au MCP de Noyau (`/api/mcp`), ou point MCP direct `/api/runners/<id>/mcp/<ressource>` |

- Clés `nrk_…` données par `GET /api/runners` aux seuls profils qui peuvent utiliser le runner (pas aux jetons d'API en lecture).
- Retirer quelqu'un du partage change les clés et coupe les connexions locales ouvertes.
- Exemple Blender : `examples/fake-blender.mjs` (faux Blender, JSON sur TCP 9876) et `examples/fake-blender-mcp.mjs` (MCP stdio) ; sur le PC :
  `node noyau-runner.mjs share mcp blender --app blender -- uvx blender-mcp`.

## Protocole

| Élément | Détail |
|---|---|
| Transport | WebSocket `/ws/runner` sur le port HTTPS de Noyau, `Authorization: Bearer nyr_<id>_<secret>` |
| TLS | certificat reconnu par le système, sinon clé publique épinglée (SHA-256 SPKI) donnée à l'appairage |
| Trame | `[type u8][flux u32][charge]` ; flux 0 = contrôle JSON (`hello`, `welcome`, `ping`, `pong`) |
| Flux | `OPEN` / `OPEN_OK` / `OPEN_FAIL` / `DATA` / `ACK` / `END` / `RESET` ; serveur pairs, runner impairs |
| Débit | crédit de 1 Mo par flux, rendu par `ACK` |
| Mise à jour | désactivée par défaut (`auto-update on` pour l'activer) ; `welcome.bundle.hash` différent → téléchargement des fichiers et de `bundle.sig`, vérification de la signature avec la clé de release épinglée dans `protocol.mjs`, sortie 75 (relance par le service) |

## Sécurité

- Noyau ne garde que le SHA-256 du jeton ; le runner ne l'affiche jamais.
- Liste blanche des deux côtés : la machine déclare ses partages, le propriétaire peut en désactiver dans Noyau ; `shell` n'est jamais annoncé.
- Mise à jour automatique : désactivée par défaut ; activée, seul un paquet signé par la clé de release de Noyau (`release-keys/`) est installé, jamais sur la seule foi d'une empreinte envoyée par le serveur.
- Révocation : fermeture immédiate (code 4401) ; le runner s'arrête (sortie 78, sans relance).
- Journal d'accès : `.data/runners/audit.jsonl` (appairage, connexion, ouverture, refus, appels d'outils MCP, octets, révocation).
