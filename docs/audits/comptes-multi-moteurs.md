# Comptes multiples pour les autres moteurs

Plusieurs comptes par moteur, comme pour Claude et Codex : ajout, connexion dans l'app, nom, badge d'offre, quota quand le moteur le donne, choix du compte par agent, bascule automatique au quota (réglage et avertissement CGU existants respectés). Chaque compte appartient au profil qui l'a ajouté.

## Avant / après

| Mesure | Avant | Après |
|---|---|---|
| Moteurs à comptes multiples | 2 (Claude, Codex) | 8 (+ Antigravity, Gemini CLI, OpenCode, Cursor, Grok, Pi) |
| Moteurs avec badge d'offre possible | 2 (détection) | tous : détection, sinon offre choisie à la main (marquée `*`) |
| Bascule automatique au quota | Claude, Codex | + Antigravity (seul autre moteur dont le quota se lit) |
| Tests unitaires (`npm test`) | 1852 | 1858, 0 échec |
| e2e nouveaux | — | `e2e/engine-accounts.spec.mjs` : 5 tests (parcours + auditUi 1280/390 px, thèmes noyau et light) |

## Principe

- Chaque compte a son dossier privé (0700) sous les comptes Noyau ; le moteur est lancé avec la variable qui déplace sa configuration.
- Profil principal : tout le dossier habituel du moteur est relié par liens symboliques, sauf les fichiers de connexion. Conversations et réglages restent communs : un fil reprend après changement de compte, seule la connexion change.
- Profil membre : dossier entièrement privé, sans lien vers le dossier personnel de l'hôte (la connexion guidée tourne hors bac à sable).
- Les variables de dossier sont ajoutées à `WRITABLE_ENV` du bac à sable (bwrap) : le dossier du compte est monté en écriture.

## Recherche (comportement réel des CLI)

| Moteur | Variable | Fichier de connexion | Connexion | Vérifié ici |
|---|---|---|---|---|
| Gemini CLI | `GEMINI_CLI_HOME` (v0.25+, ajoute `.gemini`) + `GEMINI_FORCE_ENCRYPTED_FILE_STORAGE=false` | `.gemini/oauth_creds.json` | TUI, `NO_BROWSER` | non installé : documentation et sources |
| Antigravity (agy 1.5.20) | `HOME` + `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true` | `.gemini/antigravity-cli/antigravity-oauth-token` | TUI : « Google OAuth » puis lien + code | oui |
| OpenCode | `XDG_DATA_HOME` | `opencode/auth.json` | `opencode auth login` | non installé |
| Cursor | `XDG_CONFIG_HOME` + `AGENT_CLI_CREDENTIAL_STORE=file` | `cursor/auth.json` | `login` | non installé |
| Grok | `GROK_HOME` | `auth.json` (+ `.lock`) | `login` | non installé |
| Pi | `PI_CODING_AGENT_DIR` | `auth.json` | TUI | non installé |
| Copilot, Kiro | — | trousseau / emplacement non vérifiés | — | exclus |

Vérifications sur cette machine (sans jamais afficher de jeton, seulement des noms de clés) :

- `agy -p /usage` avec un `HOME` de compte vide demande la connexion Google : l'isolation tient.
- Le même appel avec la connexion du PC affiche les lignes de quota : c'est la lecture utilisée par compte.
- Écran de connexion de la TUI : « Select login method: 1. Google OAuth », puis un lien et « paste the authorization code below: », reconnu par la connexion guidée existante.

## Badge d'offre Antigravity

- Essai en lecture seule de `loadCodeAssist` avec le jeton OAuth d'agy : réponse 200, mais ni `currentTier` ni `paidTier` (seulement `allowedTiers`, free-tier refusé `UNSUPPORTED_CLIENT`). L'offre n'est pas détectable : rien de livré côté détection.
- Repli manuel pour chaque compte Antigravity/Gemini : Gratuit, Google AI Pro, Google AI Ultra, Workspace / Code Assist Standard, Enterprise ; aussi pour le compte Antigravity du PC dans Abonnements, et pour tout moteur sans détection (liste générique).
- Le badge marque l'offre manuelle (`*`, infobulle « Offre choisie à la main ») ; une offre détectée l'emporte toujours.

## Limites

- Bascule automatique effective seulement pour Antigravity : les autres moteurs ne donnent pas leur quota, donc aucun compte n'est « confirmé disponible ».
- Gemini CLI, OpenCode, Cursor, Grok et Pi ne sont pas installés ici : comportement tiré de leur documentation et de leurs sources, non essayé en vrai.
- Les comptes des membres ne partagent pas l'historique du moteur avec le PC (dossier privé voulu).

## Correctifs d'ergonomie trouvés par l'audit

- Lignes de compte qui débordaient de la carte à 390 px (grille sans `minmax(0, 1fr)`).
- Cibles tactiles à 35 px sur téléphone, champ de code de connexion et sélecteur de compte de l'agent sans style.
- Une réponse API incomplète ne casse plus toute la page des réglages.
