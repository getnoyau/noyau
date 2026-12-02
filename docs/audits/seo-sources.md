# Sources des comparatifs concurrentiels — Noyau (`getnoyau.com`)

Vérifié directement le **28 novembre 2026** sur les dépôts GitHub et documentations officielles de chaque projet.

> Aucune affirmation non vérifiable ou comparative subjective (« plus grande communauté », « plus ancien ») n'est conservée : les fiches du site ne présentent que des faits documentés à la date ci-dessus.

---

## 1. Open WebUI (`open-webui/open-webui`)

| Affirmation publiée | Source officielle vérifiée | Date |
|---|---|---|
| Plateforme de chat IA auto-hébergée (Ollama, APIs compatibles OpenAI), extensible (Tools, Functions, MCP, RAG) | https://github.com/open-webui/open-webui/blob/main/README.md · https://docs.openwebui.com/features/ | 2026-11-28 |
| Prise en charge de Codex, Claude Code, Pi, Cursor, Grok, OpenCode et agents ACP via **Open Terminal** | https://docs.openwebui.com/features/open-terminal/agents | 2026-11-28 |
| Mode multi-utilisateur dans un seul conteneur Open Terminal (`OPEN_TERMINAL_MULTI_USER=true`, gratuit, sans séparation de noyau ni de réseau) | https://docs.openwebui.com/features/open-terminal/advanced/multi-user | 2026-11-28 |
| Orchestration de conteneurs séparés par utilisateur, discussion ou modèle (**Terminals Orchestrator**) soumise à l'**Open WebUI Enterprise License** | https://docs.openwebui.com/features/open-terminal/terminals · https://docs.openwebui.com/features/open-terminal/advanced/multi-user | 2026-11-28 |
| Rôles RBAC et groupes ; application web installable (PWA) | https://docs.openwebui.com/features/authentication-access/rbac/roles · https://docs.openwebui.com/getting-started/open-webui-as-app | 2026-11-28 |
| Licence **Open WebUI License** (BSD-3-Clause avec clause de conservation de marque au-delà de 50 utilisateurs sur 30 jours glissants) | https://github.com/open-webui/open-webui/blob/main/LICENSE | 2026-11-28 |

---

## 2. T3 Code (`pingdotgg/t3code`)

| Affirmation publiée | Source officielle vérifiée | Date |
|---|---|---|
| Plan de contrôle open source pour agents de code (Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, ACP) | https://github.com/pingdotgg/t3code/blob/main/README.md | 2026-11-28 |
| Applications bureau (macOS, Windows, Linux), web (`app.t3.codes`), iOS et Android | https://github.com/pingdotgg/t3code/blob/main/README.md · https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md | 2026-11-28 |
| Accès distant via **T3 Connect** (gratuit jusqu'à 3 machines hôtes), LAN ou Tailscale | https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md | 2026-11-28 |
| Passation portable d'historique entre moteurs, worktrees Git par fil, diffs et PR | https://github.com/pingdotgg/t3code/blob/main/README.md | 2026-11-28 |
| Instances séparées configurées manuellement par répertoire (`CLAUDE_CONFIG_DIR`) ; pas de bascule automatique multi-compte intégrée | https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md · https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md | 2026-11-28 |
| Licence **MIT** (marques et logos couverts par `TRADEMARK.md`) | https://github.com/pingdotgg/t3code/blob/main/LICENSE · https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md | 2026-11-28 |

---

## 3. LibreChat (`danny-avila/LibreChat`)

| Affirmation publiée | Source officielle vérifiée | Date |
|---|---|---|
| Plateforme de chat web multi-fournisseurs (Anthropic, OpenAI, Azure, Google, Vertex AI, AWS Bedrock, Ollama, endpoints personnalisés) | https://github.com/danny-avila/LibreChat/blob/main/README.md · https://www.librechat.ai/docs | 2026-11-28 |
| Constructeur **Agents**, prise en charge **MCP**, **Skills**, **Code Interpreter** et **Artifacts** (React/HTML/SVG/Mermaid) | https://github.com/danny-avila/LibreChat/blob/main/README.md · https://www.librechat.ai/docs/features/agents | 2026-11-28 |
| Authentification multi-utilisateur (comptes, passkeys, OAuth2/OIDC/LDAP) ; mode **BYOM** expérimental introduit en v0.8.9 | https://github.com/danny-avila/LibreChat/blob/main/README.md | 2026-11-28 |
| Licence **MIT** | https://github.com/danny-avila/LibreChat/blob/main/LICENSE | 2026-11-28 |

---

## 4. Paseo (`getpaseo/paseo`)

| Affirmation publiée | Source officielle vérifiée | Date |
|---|---|---|
| Orchestrateur open source d'agents de code (Claude Code, Codex, Copilot, OpenCode, Pi, Antigravity, Muse Code) sur bureau, web, iOS, Android et CLI | https://github.com/getpaseo/paseo/blob/main/README.md | 2026-11-28 |
| Worktrees Git parallèles et orchestration inter-agents | https://github.com/getpaseo/paseo/blob/main/README.md · https://paseo.sh/docs/parallel-development | 2026-11-28 |
| Registre public de plugins (`paseo plugin add owner/slug`) | https://github.com/getpaseo/paseo/blob/main/README.md · https://paseo.sh/plugins | 2026-11-28 |
| Relais chiffré de bout en bout optionnel (`packages/relay`, `getpaseo/paseo-relay`) | https://github.com/getpaseo/paseo/blob/main/README.md · https://github.com/getpaseo/paseo-relay | 2026-11-28 |
| Communauté active (Discord et Reddit `r/PaseoAI`) | https://github.com/getpaseo/paseo/blob/main/README.md | 2026-11-28 |
| Licence **Apache-2.0** | https://github.com/getpaseo/paseo/blob/main/LICENSE | 2026-11-28 |

---

## 5. Précisions et reformulations effectuées lors de la vérification

1. **Open WebUI (terminaux multi-utilisateurs)** : précision apportée entre le mode multi-utilisateur dans un conteneur unique (inclus gratuitement dans Open Terminal, sans isolation noyau) et l'orchestrateur **Terminals** avec conteneurs séparés par utilisateur (soumis à l'Open WebUI Enterprise License).
2. **T3 Code & gestion des comptes** : retrait de toute référence aux « conditions des fournisseurs » dans les FAQ publiques et de la question « Pourquoi Noyau propose-t-il la bascule… et pas T3 Code » ; formulation neutre décrivant la gestion multi-comptes et multi-moteurs dans Noyau face aux instances manuelles (`CLAUDE_CONFIG_DIR`) dans T3 Code.
3. **LibreChat (BYOM)** : mention explicite du mode expérimental BYOM apparu dans LibreChat v0.8.9 afin de ne pas présenter LibreChat comme strictement dépourvu d'intégration locale.
4. **Paseo (communauté et licence)** : ajout de la licence vérifiée **Apache-2.0** et remplacement des formulations comparatives non mesurées (« communauté plus ancienne / plus grande ») par les faits vérifiables (registre public `paseo.sh/plugins`, canaux Discord / `r/PaseoAI`, relais chiffré `getpaseo/paseo-relay`).
