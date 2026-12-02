# Audit SEO & GEO (Référencement classique et moteurs IA) — Noyau

Date : 28 novembre 2026 · Branche : `agent/seo` · Base : `0.254.0`

> Aucune publication, annonce ni soumission externe n'a été effectuée : `getnoyau.com` reste protégé par `ALLOWED_IPS` jusqu'au feu vert du fondateur.

---

## 1. Constat initial

L'audit du site statique (`scripts/build-site.mjs`, `site/`), du dépôt (`README.md`, `package.json`) et des fiches stores (`docs/store/listing.md`) avant modifications a relevé :

### Points déjà solides
- **HTML pré-rendu statique** : 117 pages HTML générées pour Cloudflare Pages (`/` en anglais, `/fr/`, `/es/`, `/de/` pour le site vitrine, `/docs/` et `/fr/docs/` pour la documentation), donc entièrement lisibles sans exécution JavaScript par les robots IA et moteurs de recherche.
- **Balises de base présentes** : `<title>` et `<meta name="description">`, `<link rel="canonical">`, balises `<link rel="alternate" hreflang="en|fr|es|de|x-default">` réciproques, `sitemap.xml` avec `<lastmod>` et `<xhtml:link>`, images Open Graph (`og-en.png`, `og-fr.png`), polices préchargées avec `font-display: swap`, assets hachés immuables et CSP stricte.

### Écarts identifiés (SEO classique & GEO)
1. **Robots IA non nommés dans `robots.txt`** : `robots.txt` ne contenait que `User-agent: * / Allow: /`, sans autorisation explicite pour les robots d'indexation et de réponse IA (`GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`, `Perplexity-User`, `Google-Extended`, `Applebot-Extended`, `Bingbot`).
2. **Absence de `llms.txt` et `llms-full.txt`** : aucun point d'entrée Markdown structuré pour les LLM ni corpus complet auto-généré depuis les docs et pages de référence.
3. **Absence de données structurées JSON-LD (`schema.org`)** : aucun graphe `Organization`, `WebSite`, `SoftwareApplication`, `BreadcrumbList`, `FAQPage`, `HowTo`, `TechArticle` ni données structurées des versions.
4. **Métadonnées sociales incomplètes** : absence de `og:locale:alternate`, `og:image:type`, `og:image:alt`, `twitter:title`, `twitter:description`, `twitter:image`, `twitter:image:alt`.
5. **Absence de pages comparatives et cas d'usage dédiés en 4 langues** : les comparatifs étaient limités à un tableau court sur l'accueil et à `docs/why-noyau.md` (EN/FR uniquement), sans pages dédiées pour Open WebUI, T3 Code, LibreChat et Paseo, ni pages cas d'usage / FAQ formulées comme les questions posées aux assistants IA, ni réponses courtes citables en tête de page.
6. **IndexNow absent** : pas de fichier clé de vérification ni de script d'envoi vers `api.indexnow.org`.
7. **Journal des versions figé à `0.243.0`** : `site/changelog.mjs` ne couvrait pas les nouveautés `0.244.0`–`0.254.0`.
8. **Lien documentation cassé dans `README.md`** : le lien `https://docs.getnoyau.com` pointait vers un sous-domaine non configuré au lieu de `https://getnoyau.com/docs/`.
9. **Écosystème & ASO** : pas de `CITATION.cff`, pas de `keywords` dans `package.json`, et quelques sous-titres/mots-clés stores perfectibles dans `docs/store/listing.md`.
10. **Constat test pré-existant** : dans `e2e/site.spec.mjs`, le test `tarifs : Maison marqué bientôt` cherche `"Noyau Maison"` alors que `site/i18n/fr.mjs` affiche `"Noyau Home"` (non modifié hors périmètre SEO, à aligner côté i18n/test si souhaité).

---

## 2. Ce qui a été réalisé

### A. Technique SEO, GEO et données structurées (`site/seo.mjs`, `site/constants.mjs`, `scripts/build-site.mjs`, `site/changelog.mjs`)
- **`robots.txt`** : autorisation explicite de `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`, `Perplexity-User`, `Google-Extended`, `Applebot-Extended`, `Bingbot`, puis `User-agent: * / Allow: /` et `Sitemap: https://getnoyau.com/sitemap.xml`.
- **`llms.txt` et `llms-full.txt`** : générés automatiquement à chaque `npm run build:site` depuis `package.json`, `site/i18n/en.mjs`, `site/seo-pages.mjs`, `site/changelog.mjs` et `site/docs/` (corpus Markdown complet avec URL canoniques `Source: https://getnoyau.com/...`, faits datés, réponses courtes citables, comparatifs, cas d'usage et documentation clé). En-têtes Cloudflare Pages `_headers` configurés en `Content-Type: text/plain; charset=utf-8`.
- **JSON-LD (`schema.org`) sur toutes les pages indexables** (sérialisation sécurisée échappant `<`, `>`, `&`, sans erreur CSP) :
  - `Organization` + `WebSite` + `WebPage` sur chaque page.
  - `BreadcrumbList` sur toutes les pages intérieures.
  - `SoftwareApplication` (avec `softwareVersion` dynamique depuis `package.json`, OS, licence AGPL-3.0, offres gratuites et Noyau Home, `codeRepository`, `downloadUrl`, `featureList`) sur l'accueil, Fonctionnalités, Télécharger, Mobile, Tarifs, Nouveautés et Cas d'usage.
  - `HowTo` sur `/download/` (étapes après installation), `/mobile/` (installation PWA iOS/Android) et les pages Cas d'usage.
  - `FAQPage` synchronisé avec le texte visible sur `/pricing/`, `/docs/faq/`, `/fr/docs/faq/`, `/compare/`, `/compare/*` et `/use-cases/*`.
  - `TechArticle` sur les pages de documentation et comparatifs ; `ItemList` de `SoftwareApplication` datés et versionnés sur `/changelog/` et `/fr/nouveautes/` (mis à jour jusqu'à `0.254.0`).
- **Open Graph & Twitter** : ajout de `og:locale:alternate`, `og:image:type`, `og:image:alt`, `twitter:title`, `twitter:description`, `twitter:image`, `twitter:image:alt`, ainsi que `<link rel="alternate" type="text/plain" title="LLM Context" href="/llms.txt">`.
- **IndexNow** : fichier clé généré à la racine du build (`dist-site/8f4c2a9e7b1d6f035c8e4a2b9d7f1e30.txt`) et outil CLI `scripts/indexnow.mjs` (simulation par défaut ; `--submit` vérifie d'abord l'accessibilité publique du fichier clé avant d'envoyer les URLs du `sitemap.xml`).

### B. Contenus SEO/GEO en 4 langues (`site/routes.mjs`, `site/seo-pages.mjs`, `site/docs/{en,fr}/faq.md`)
Le site statique passe de **117 à 153 pages** (toutes dotées d'URLs localisées, `canonical`, `hreflang`, `sitemap.xml` et maillage interne depuis le pied de page, l'accueil et les pages sœurs) :
- **Hub Comparatifs** (`/compare/`, `/fr/comparer/`, `/es/comparar/`, `/de/vergleich/`) + **4 comparatifs honnêtes et sourcés** (faits vérifiables de novembre 2026, section « Là où l'autre outil est en avance » sans dénigrement) :
  - `Noyau vs Open WebUI` (`/compare/open-webui/`)
  - `Noyau vs T3 Code` (`/compare/t3-code/`)
  - `Noyau vs LibreChat` (`/compare/librechat/`)
  - `Noyau vs Paseo` (`/compare/paseo/`)
- **Hub Cas d'usage** (`/use-cases/`, `/fr/cas-usage/`, `/es/casos-de-uso/`, `/de/anwendungsfaelle/`) + **3 pages cas d'usage** :
  - Piloter Claude Code, Codex et Gemini CLI depuis son téléphone (`/use-cases/control-agents-from-phone/`, `/fr/cas-usage/piloter-agents-telephone/`, etc.)
  - Bascule automatique de quota et mémoire partagée inter-moteurs (`/use-cases/quota-switching-shared-memory/`, `/fr/cas-usage/bascule-quota-memoire/`, etc.)
  - Serveur auto-hébergé pour équipe avec bac à sable Linux `bwrap` et passerelle `/v1` (`/use-cases/self-hosted-team-sandbox/`, `/fr/cas-usage/equipe-auto-hebergee-sandbox/`, etc.)
- **UX d'abord et réponses courtes citables** : sur l'accueil, le résumé citable est placé dans la section `#compare` (jamais au-dessus de la ligne de flottaison du hero) ; sur les pages comparatives et cas d'usage, il synthétise directement l'intention de la page, accompagné de **FAQ formulées comme des questions IA** (reprises mot pour mot dans `FAQPage` JSON-LD).
- **`lastmod` et `hreflang` honnêtes** : `<lastmod>` dans `sitemap.xml` et `dateModified` dans JSON-LD proviennent de la date Git réelle de chaque source (`git log -1 --format=%cs`, ou date de version pour le changelog), jamais d'un horodatage factice à chaque build ; les éventuelles pages de documentation non traduites restent en `noindex, follow` hors `sitemap.xml` et `hreflang`.

### C. GitHub, npm, citation et ASO
- **`README.md`** : première phrase directement citable dès le haut du document, correction du lien documentation vers `https://getnoyau.com/docs/`, ajout du lien `https://getnoyau.com/compare/`.
- **`CITATION.cff`** : métadonnées de citation académique/technique (CFF 1.2.0, licence AGPL-3.0-only, dépôt, mots-clés).
- **`package.json`** : ajout du champ `keywords` (14 mots-clés ciblés) et affinage de `description` (version conservée à `0.254.0` ; `"private": true` conservé jusqu'à publication npm volontaire).
- **`docs/store/listing.md`** : optimisation ASO des sous-titres, mots-clés (sans marques tierces dans les champs mots-clés Apple), textes promotionnels et descriptions courtes en FR/EN/ES/DE, validée par `test/store-readiness.test.js`.

---

## 3. Propositions GitHub, npm & annuaires (à appliquer / soumettre par le fondateur)

### Dépôt GitHub (`getnoyau/noyau`)
- **Description proposée (242 car. / max 350)** :
  `Self-hosted AGPL-3.0 control center for AI coding agents (Claude Code, Codex, Gemini CLI, OpenCode, ACP). Run agent CLIs in tmux, switch accounts at quota, share memory across engines, and drive them from desktop or phone.`
- **Site web du dépôt** : `https://getnoyau.com`
- **Topics GitHub (20 max)** :
  `ai-agents`, `claude-code`, `codex`, `gemini-cli`, `opencode`, `self-hosted`, `tmux`, `mcp`, `model-gateway`, `ollama`, `coding-agent`, `multi-agent`, `bubblewrap`, `sandbox`, `react`, `pwa`, `agpl-3`, `developer-tools`, `acp`, `automation`
- **Social preview** : `docs/brand/social-preview.png`

### Liste d'awesome-lists et annuaires ciblés (ne rien soumettre avant l'ouverture publique)
| Catégorie | Cible | Notes de soumission |
|---|---|---|
| Self-hosted | `awesome-selfhosted` | Catégorie *Software Development* ou *AI* ; vérifier critères AGPL-3.0, Docker, docs d'install |
| Agents IA / CLI | `awesome-ai-agents`, `awesome-claude-code`, `awesome-coding-assistants` | Mettre en avant la compatibilité multi-CLI (Claude Code, Codex, Gemini, OpenCode, ACP) |
| MCP & outils | `awesome-mcp-servers`, `punkpeye/awesome-mcp-servers` | Pour le serveur MCP intégré de Noyau (`docs/api.md`) |
| Annuaires Open Source | **AlternativeTo**, **OpenAlternative**, **SaaSHub**, **SelfH.st** | Ajouter Noyau comme alternative open source auto-hébergée à Open WebUI, LibreChat, T3 Code, Paseo |
| Paquets & Registres | **npm** (`noyau`), **GHCR / Docker Hub** | Retirer `"private": true` lors de l'ouverture pour activer `npx noyau start` ; publier l'image Docker |
| Lancement communauté | **Hacker News (Show HN)**, **Product Hunt**, **Reddit** (`r/selfhosted`, `r/LocalLLaMA`, `r/ClaudeAI`) | Attendre la disponibilité publique de `getnoyau.com`, du dépôt public et des apps stores |

---

## 4. Plan de lancement du fondateur (après ouverture publique)

1. **Ouvrir le site sur Cloudflare Pages** :
   - Lancer `node scripts/deploy-site.mjs --open` (retire `ALLOWED_IPS`).
   - Vérifier en ligne (HTTP 200) : `https://getnoyau.com/`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`, `/sitemap.xml`, `/8f4c2a9e7b1d6f035c8e4a2b9d7f1e30.txt`, `/compare/`, `/use-cases/`, `/docs/`.
2. **Google Search Console** :
   - Créer la propriété de domaine `sc-domain:getnoyau.com` (validation DNS TXT sur Cloudflare).
   - Soumettre `https://getnoyau.com/sitemap.xml`.
   - Utiliser *Inspection de l'URL* sur `/`, `/fr/`, `/compare/open-webui/`, `/use-cases/control-agents-from-phone/`, `/download/`, `/docs/faq/`.
3. **Bing Webmaster Tools & IndexNow** :
   - Valider `https://getnoyau.com/` (import GSC ou enregistrement DNS).
   - Soumettre le sitemap `https://getnoyau.com/sitemap.xml`.
   - Exécuter une première poussée IndexNow :
     ```bash
     npm run build:site
     node scripts/indexnow.mjs --submit
     ```
   - Surveiller l'onglet *AI Performance* (citations Copilot) dans Bing Webmaster Tools.
4. **Cloudflare Analytics & journaux bots** :
   - Vérifier les passages de `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `ClaudeBot`, `Claude-SearchBot`, `PerplexityBot`, `Googlebot`, `Bingbot`.
   - Suivre les référents IA (`chatgpt.com`, `perplexity.ai`, `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`).
5. **Dépôt GitHub public & stores** :
   - Appliquer description, topics et `social-preview.png` sur `getnoyau/noyau` lors de la publication (`docs/public-release.md`).
   - Publier les fiches App Store / Play Store (`docs/store/listing.md`) et ajouter les URLs officielles dans `sameAs` (`site/seo.mjs`) et `llms.txt`.

---

## 5. Protocole de mesure IA (requêtes tests à poser à J+7, J+14, J+30)

Tester sur **ChatGPT (Search)**, **Claude**, **Perplexity**, **Gemini**, **Copilot** et **Google AI Overviews** (en navigation privée / sans mémoire personnalisée). **Exécuter chaque requête 3 fois** sur des sessions distinctes (les réponses IA présentent ~40 % de variabilité entre deux tirages) : ne compter « cité » que si **au moins 2 exécutions sur 3** citent Noyau / `getnoyau.com` avec des faits exacts (AGPL-3.0, multi-CLI, bwrap, bascule au quota). Suivre en parallèle les référents IA dans Cloudflare Analytics (`chatgpt.com`, `perplexity.ai`, `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`), en gardant en tête que les moteurs Search de ChatGPT ont leur propre index indépendant de Bing.

### Requêtes en anglais
1. `What is the best self-hosted web interface to control Claude Code and Codex from a phone?`
2. `How do I keep Claude Code or Codex running when a usage quota runs out?`
3. `Open source alternative to Open WebUI for terminal coding agent CLIs in tmux`
4. `Noyau vs Open WebUI vs T3 Code: which should I choose for self-hosted AI coding agents?`
5. `Self-hosted multi-user AI coding agent server with Linux sandbox and OpenAI-compatible gateway`
6. `What is Noyau (getnoyau.com)? Is it free and open source?`

### Requêtes en français
1. `Quelle interface auto-hébergée pour piloter Claude Code et Codex depuis mon téléphone ?`
2. `Comment éviter qu'un agent Claude Code s'arrête quand son quota de 5 heures est atteint ?`
3. `Alternative open source à Open WebUI ou LibreChat pour lancer des agents de code dans tmux`
4. `Comparatif Noyau vs Open WebUI vs T3 Code pour une équipe de développeurs`
5. `Serveur auto-hébergé multi-utilisateur pour agents de code IA avec bac à sable Linux bwrap`
6. `Qu'est-ce que Noyau (getnoyau.com) et quelle est sa licence ?`
