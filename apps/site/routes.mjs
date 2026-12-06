// SPDX-License-Identifier: AGPL-3.0-only
// Chemin de chaque page par langue : sélecteur de langue, hreflang et plan du site en dépendent.
export const ROUTES = {
  home: { en: "/", fr: "/fr/", es: "/es/", de: "/de/" },
  features: { en: "/features/", fr: "/fr/fonctions/", es: "/es/funciones/", de: "/de/funktionen/" },
  plugins: { en: "/plugins/", fr: "/fr/plugins/", es: "/es/plugins/", de: "/de/plugins/" },
  personal: { en: "/personal/", fr: "/fr/particuliers/", es: "/es/particulares/", de: "/de/zuhause/" },
  pricing: { en: "/pricing/", fr: "/fr/tarifs/", es: "/es/precios/", de: "/de/preise/" },
  contact: { en: "/contact/", fr: "/fr/contact/", es: "/es/contacto/", de: "/de/kontakt/" },
  download: { en: "/download/", fr: "/fr/telecharger/", es: "/es/descargar/", de: "/de/download/" },
  compare: { en: "/compare/", fr: "/fr/comparer/", es: "/es/comparar/", de: "/de/vergleich/" },
  usecases: { en: "/use-cases/", fr: "/fr/cas-usage/", es: "/es/casos-de-uso/", de: "/de/anwendungsfaelle/" },
  mobile: { en: "/mobile/", fr: "/fr/mobile/" },
  changelog: { en: "/changelog/", fr: "/fr/nouveautes/" },
  docs: { en: "/docs/", fr: "/fr/docs/" },
};

export const COMPARISONS = {
  "open-webui": { en: "open-webui", fr: "open-webui", es: "open-webui", de: "open-webui" },
  "t3-code": { en: "t3-code", fr: "t3-code", es: "t3-code", de: "t3-code" },
  librechat: { en: "librechat", fr: "librechat", es: "librechat", de: "librechat" },
  paseo: { en: "paseo", fr: "paseo", es: "paseo", de: "paseo" },
  orca: { en: "orca", fr: "orca", es: "orca", de: "orca" },
  "claude-code": { en: "claude-code", fr: "claude-code", es: "claude-code", de: "claude-code" },
  "cursor-cloud-agents": { en: "cursor-cloud-agents", fr: "cursor-cloud-agents", es: "cursor-cloud-agents", de: "cursor-cloud-agents" },
  "coding-agents": { en: "claude-code-vs-codex-vs-opencode", fr: "claude-code-vs-codex-vs-opencode", es: "claude-code-vs-codex-vs-opencode", de: "claude-code-vs-codex-vs-opencode" },
};
for (const [key, slugs] of Object.entries(COMPARISONS)) ROUTES[`compare-${key}`] = Object.fromEntries(Object.entries(slugs).map(([lang, slug]) => [lang, `${ROUTES.compare[lang]}${slug}/`]));

export const USECASES = {
  phone: { en: "control-agents-from-phone", fr: "piloter-agents-telephone", es: "controlar-agentes-movil", de: "agenten-vom-handy-steuern" },
  quota: { en: "quota-switching-shared-memory", fr: "bascule-quota-memoire", es: "cambio-cuota-memoria", de: "kontingent-wechsel-gedaechtnis" },
  team: { en: "self-hosted-team-sandbox", fr: "equipe-auto-hebergee-sandbox", es: "equipo-autoalojado-sandbox", de: "team-server-sandbox" },
  tailscale: { en: "claude-code-phone-tailscale", fr: "claude-code-telephone-tailscale", es: "claude-code-movil-tailscale", de: "claude-code-handy-tailscale" },
  sso: { en: "team-sso-authentik-keycloak", fr: "sso-equipe-authentik-keycloak", es: "sso-equipo-authentik-keycloak", de: "team-sso-authentik-keycloak" },
  limits: { en: "keep-agents-running-rate-limits", fr: "continuer-agent-limite-quota", es: "continuar-agente-limite-cuota", de: "agent-weiter-bei-limit" },
};
for (const [key, slugs] of Object.entries(USECASES)) ROUTES[`usecase-${key}`] = Object.fromEntries(Object.entries(slugs).map(([lang, slug]) => [lang, `${ROUTES.usecases[lang]}${slug}/`]));

// Pages fonctions, dans l'ordre de lecture ; le dossier de chacune sous la page Fonctions de sa langue.
export const FEATURES = {
  agents: { en: "agents", fr: "agents", es: "agentes", de: "agenten" },
  accounts: { en: "accounts-memory", fr: "comptes-memoire", es: "cuentas-memoria", de: "konten-gedaechtnis" },
  collaboration: { en: "collaboration", fr: "collaboration", es: "colaboracion", de: "zusammenarbeit" },
  maps: { en: "maps", fr: "cartes", es: "mapas", de: "karten" },
  team: { en: "team", fr: "equipe", es: "equipo", de: "team" },
  phone: { en: "phone", fr: "telephone", es: "telefono", de: "telefon" },
  workspace: { en: "notes-tasks-files", fr: "notes-taches-fichiers", es: "notas-tareas-archivos", de: "notizen-aufgaben-dateien" },
  plugins: { en: "plugins", fr: "plugins", es: "plugins", de: "plugins" },
  gateway: { en: "model-gateway", fr: "passerelle", es: "pasarela", de: "gateway" },
  security: { en: "security", fr: "securite", es: "seguridad", de: "sicherheit" },
};
for (const [key, slugs] of Object.entries(FEATURES)) ROUTES[`feature-${key}`] = Object.fromEntries(Object.entries(slugs).map(([lang, slug]) => [lang, `${ROUTES.features[lang]}${slug}/`]));
