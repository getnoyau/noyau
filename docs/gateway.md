# Passerelle de modèles (`/v1`)

API compatible OpenAI servie par Noyau : les outils locaux (OpenCode, Continue, Cline, Aider, scripts) utilisent les modèles du serveur avec une clé `ny_` par utilisateur. Réglages > Passerelle de modèles.

## Routes

| Route | Format |
|---|---|
| `GET /v1/models`, `GET /v1/models/:id` | OpenAI, filtré par les règles du compte |
| `POST /v1/chat/completions` | OpenAI, flux SSE relayé événement par événement |
| `POST /v1/completions`, `POST /v1/embeddings` | OpenAI |
| `POST /v1/messages` | Anthropic (texte et images, sans outils), converti vers chat/completions |

Auth : `Authorization: Bearer ny_…` (ou `x-api-key` pour `/v1/messages`). Jamais de clé en query string. Les jetons `nyk_` et les sessions n'ouvrent pas `/v1`. HTTPS obligatoire hors boucle locale (403 `https_required`, pas de redirection).

## Données (`.data/gateway/`, fichiers 0600)

| Fichier | Contenu |
|---|---|
| `keys.json` | clés : empreinte SHA-256, nom, expiration, profil fixé à la création |
| `providers.json` | fournisseurs amont ; clé amont chiffrée AES-256-GCM (`apiKeySealed`) |
| `secret.key` | clé de chiffrement locale (32 octets) |
| `policy.json` | activation, taille max, règles par rôle et exceptions par compte |
| `usage.jsonl` | un appel par ligne : compte, clé, modèle, jetons, durée, statut, erreur |

## Règles

- Fournisseurs : `ollama` (racine, `/v1` ajouté) ou `openai` (vLLM, LiteLLM, LM Studio, orchestrateur). Préfixe facultatif (`atlas/qwen`). L'Ollama de l'instance (Administration > Moteurs) apparaît en fournisseur virtuel si `createGateway({ ollama, engineEnabled })` le reçoit et que `engineEnabled("ollama")` est vrai.
- Règle effective = rôle (`admin`/`user`) puis exception du compte ; `models: null` = tous, joker `*` en fin de nom ; `rpm` et `tokensPerDay` `null` = illimité.
- Désactivation ou suppression d'un compte : toutes ses clés `ny_` sont révoquées.
- La clé amont ne sort que vers le fournisseur ; elle est masquée dans les erreurs relayées et n'est jamais renvoyée à l'interface (`hasApiKey` seulement).
- Usage : coût équivalent API par `resolvePrice` (`apps/server/usage-pricing.js`) avec les prix de la page Usage ; modèle sans tarif connu = estimation (`estimated`, `estimatedFrom`), affichée « ≈ ».

## Robustesse

Délai d'en-têtes et d'inactivité par fournisseur (5 s à 30 min), annulation propagée à l'amont quand le client coupe (`cancelled` dans l'usage), corps limité (413), réponses non streamées plafonnées à 64 Mo, erreurs au format OpenAI (`{ error: { message, type, code } }`) ou Anthropic. Jetons estimés (≈ caractères / 4) si l'amont n'en renvoie pas.

## Tests

`apps/server/gateway.test.js`, `apps/server/gateway.integration.test.js` (faux amont : flux, annulation, 401/403/404/413/429, fuite de clé), `e2e/gateway-settings.spec.mjs`.
