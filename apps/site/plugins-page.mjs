// SPDX-License-Identifier: AGPL-3.0-only
// Localized copy for the public /plugins/ directory page.

import { extraPages } from "./i18n/extra.mjs";

export const PLUGINS_COPY = {
  en: {
    nav: "Plugins",
    title: "Plugins · Noyau",
    description: "Extend Noyau with signed community plugins: Ed25519-verified catalogue, pinned Git commits, explicit permissions and an open TypeScript/JS SDK.",
    eyebrow: "Plugin ecosystem",
    h1: "Extend Noyau with signed community plugins.",
    lead: "Add custom panels, project tabs, agent tools, workflow hooks and external integrations — verified with Ed25519 signatures and explicit permissions before anything installs.",
    ctaPrimary: "Build a plugin",
    ctaSecondary: "Browse registry on GitHub",
    trustTitle: "Designed for security first",
    trust: [
      ["Ed25519 signed index", "Noyau verifies index.json.sig against its built-in public key before offering any plugin."],
      ["Pinned immutable commits", "Every version points to a 40-character commit hash — never a moving branch."],
      ["Explicit permissions", "Notes, files, network hosts and tools are declared in noyau-plugin.json and shown before install."],
      ["Source-only & auditable", "No opaque binaries or minified blobs: every file is readable source code checked in CI."],
    ],
    catalogTitle: "What plugins can add",
    catalogLead: "Install from Administration › Plugins › Install › Noyau catalogue, or directly from any Git repository.",
    buildTitle: "Publish a plugin in 3 steps",
    buildLead: "Start from the official example, validate locally, and open a pull request to the signed catalogue.",
    steps: [
      ["Scaffold & validate", "Start from examples/plugins/hello, declare your permissions in noyau-plugin.json and run npx noyau-plugin validate."],
      ["Test live in Noyau", "Install your Git repository directly in Administration › Plugins › Install › Git to test on your own machine."],
      ["Publish to the signed catalogue", "Open a PR in getnoyau/noyau-plugins with your pinned 40-character commit hash. CI verifies and signs the index automatically."],
    ],
    cmd: "npx noyau-plugin validate",
  },
  fr: {
    nav: "Plugins",
    title: "Plugins · Noyau",
    description: "Étendez Noyau avec des plugins communautaires signés : catalogue vérifié Ed25519, commits Git épinglés, permissions explicites et SDK ouvert.",
    eyebrow: "Écosystème de plugins",
    h1: "Étendez Noyau avec des plugins communautaires signés.",
    lead: "Ajoutez des panneaux sur mesure, onglets de projet, outils d'agents, hooks et connecteurs externes — vérifiés par signature Ed25519 et permissions explicites avant toute installation.",
    ctaPrimary: "Créer un plugin",
    ctaSecondary: "Voir le registre sur GitHub",
    trustTitle: "Pensé pour la sécurité d'abord",
    trust: [
      ["Index signé Ed25519", "Noyau vérifie index.json.sig avec sa clé publique intégrée avant de proposer un plugin."],
      ["Commits immuables épinglés", "Chaque version pointe sur un hash de 40 caractères — jamais sur une branche mouvante."],
      ["Permissions explicites", "Notes, fichiers, domaines réseau et outils sont déclarés dans noyau-plugin.json et affichés avant installation."],
      ["Code source auditable", "Aucun binaire opaque ni bundle minifié : chaque fichier est du code source lisible contrôlé en CI."],
    ],
    catalogTitle: "Ce que les plugins peuvent ajouter",
    catalogLead: "Installez depuis Administration › Plugins › Installer › Catalogue Noyau, ou directement depuis n'importe quel dépôt Git.",
    buildTitle: "Publier un plugin en 3 étapes",
    buildLead: "Partez de l'exemple officiel, validez en local, puis ouvrez une pull request sur le catalogue signé.",
    steps: [
      ["Initialiser et valider", "Partez de examples/plugins/hello, déclarez vos permissions dans noyau-plugin.json et lancez npx noyau-plugin validate."],
      ["Tester en direct dans Noyau", "Installez votre dépôt Git depuis Administration › Plugins › Installer › Git pour tester sur votre machine."],
      ["Publier dans le catalogue signé", "Ouvrez une PR dans getnoyau/noyau-plugins avec le hash exact du commit. La CI vérifie et signe l'index automatiquement."],
    ],
    cmd: "npx noyau-plugin validate",
  },
  es: {
    nav: "Plugins",
    title: "Plugins · Noyau",
    description: "Amplía Noyau con plugins comunitarios firmados: catálogo Ed25519, commits Git fijados, permisos explícitos y SDK abierto.",
    eyebrow: "Ecosistema de plugins",
    h1: "Amplía Noyau con plugins comunitarios firmados.",
    lead: "Añade paneles, pestañas de proyecto, herramientas para agentes, hooks e integraciones externas — verificados con firma Ed25519 y permisos explícitos.",
    ctaPrimary: "Crear un plugin",
    ctaSecondary: "Ver el registro en GitHub",
    trustTitle: "Seguridad ante todo",
    trust: [
      ["Índice firmado Ed25519", "Noyau verifica index.json.sig con su clave pública antes de mostrar un plugin."],
      ["Commits inmutables", "Cada versión apunta a un hash exacto de 40 caracteres, nunca a una rama."],
      ["Permisos explícitos", "Notas, archivos, dominios de red y herramientas se muestran antes de instalar."],
      ["Solo código fuente", "Sin binarios opacos ni código minificado: todo se valida en CI."],
    ],
    catalogTitle: "Qué pueden añadir los plugins",
    catalogLead: "Instala desde Administración › Plugins › Instalar › Catálogo Noyau, o directamente desde cualquier repositorio Git.",
    buildTitle: "Publica un plugin en 3 pasos",
    buildLead: "Parte del ejemplo oficial, valida en local y abre una PR en el catálogo firmado.",
    steps: [
      ["Crear y validar", "Usa examples/plugins/hello y ejecuta npx noyau-plugin validate."],
      ["Probar en Noyau", "Instala tu repositorio desde Administración › Plugins › Instalar › Git."],
      ["Publicar", "Abre una PR en getnoyau/noyau-plugins con tu commit fijado."],
    ],
    cmd: "npx noyau-plugin validate",
  },
  de: {
    nav: "Plugins",
    title: "Plugins · Noyau",
    description: "Erweitere Noyau mit signierten Community-Plugins: Ed25519-Katalog, gepinnte Git-Commits, klare Berechtigungen und offenes SDK.",
    eyebrow: "Plugin-Ökosystem",
    h1: "Erweitere Noyau mit signierten Community-Plugins.",
    lead: "Füge eigene Panels, Projekt-Tabs, Agenten-Tools, Hooks und externe Integrationen hinzu — geprüft per Ed25519-Signatur und expliziten Berechtigungen.",
    ctaPrimary: "Plugin bauen",
    ctaSecondary: "Registry auf GitHub ansehen",
    trustTitle: "Sicherheit zuerst",
    trust: [
      ["Ed25519-signierter Index", "Noyau prüft index.json.sig gegen den eingebauten öffentlichen Schlüssel."],
      ["Unveränderliche Commits", "Jede Version verweist auf einen 40-stelligen Commit-Hash statt auf einen Branch."],
      ["Explizite Rechte", "Notizen, Dateien, Netzwerk-Hosts und Tools werden vor der Installation angezeigt."],
      ["Nur lesbarer Quellcode", "Keine Binärdateien oder minifizierten Bundles — alles wird in der CI geprüft."],
    ],
    catalogTitle: "Was Plugins erweitern können",
    catalogLead: "Installiere über Administration › Plugins › Installieren › Noyau-Katalog oder direkt aus jedem Git-Repository.",
    buildTitle: "Plugin in 3 Schritten veröffentlichen",
    buildLead: "Starte mit dem offiziellen Beispiel, prüfe lokal und öffne eine PR für den signierten Katalog.",
    steps: [
      ["Erstellen & prüfen", "Nutze examples/plugins/hello und führe npx noyau-plugin validate aus."],
      ["Direkt in Noyau testen", "Installiere dein Git-Repo unter Administration › Plugins › Installieren › Git."],
      ["Veröffentlichen", "Öffne eine PR in getnoyau/noyau-plugins mit deinem gepinnten Commit-Hash."],
    ],
    cmd: "npx noyau-plugin validate",
  },
};
Object.assign(PLUGINS_COPY, extraPages("plugins"));

// Catalog section built from the signed registry snapshot (apps/site/plugins-registry.json). English only until the
// next release; other languages fall back to it.
export const PLUGINS_CATALOG_COPY = {
  en: {
    all: "All",
    signed: "Signed",
    signedHint: "Listed in the Ed25519-signed registry, pinned to one commit",
    types: { view: "View", widget: "Widget", command: "Command", tool: "Agent tool", agent: "Agent hook", background: "Background", offline: "Offline", theme: "Theme" },
    filterLabel: "Filter plugins by type",
    details: "Details",
    adds: "What it adds",
    permissions: "Permissions it asks for",
    risk: { low: "Low", medium: "Moderate", high: "High", critical: "Critical" },
    history: "Version history",
    source: "Source",
    pinned: "Pinned commit",
    license: "License",
    works: "Works with Noyau",
    author: "Author",
    install: "Install it from Administration › Plugins › Catalog: one click, then confirm its permissions.",
    empty: "No signed plugin is listed yet.",
    buildTitle: "Build your own",
    buildLead: "Plugins are plain JavaScript with a manifest. Start from an example, read the guide, then submit it to the signed catalog.",
    guide: "Read the plugin guide",
    examples: "Examples to start from",
  },
};
// Registry and example text by language, over the English of the registry and of each example manifest.
// The French registry text was the original one; other languages are added at release time.
export const REGISTRY_TEXT = {
  en: {
    hello: { name: "Hello" },
  },
  fr: {
    "noyau-budget": { name: "Budget", description: "Dépenses du mois, épargne, comptes bancaires reliés par Enable Banking, conseils et agent budget." },
    "noyau-calendar": { name: "Calendrier", description: "Agenda des tâches à échéance, abonnements iCal partageables entre comptes et export .ics." },
    "noyau-groceries": { name: "Courses", description: "Menus de la semaine, liste de courses partagée par le foyer, recettes importées et prix datés des magasins." },
    "noyau-social": { name: "Social", description: "Chiffres, calendrier de publication, aperçu du profil, page de marque, audit et tendances pour les comptes sociaux de chaque projet. Publie seulement les posts que vous programmez, via un service que vous connectez." },
    hello: { name: "Bonjour" },
  },
};
