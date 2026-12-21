// SPDX-License-Identifier: AGPL-3.0-only
// Documentation published on getnoyau.com/docs/: order, source per language and internal parts removed.
// src: path from the repo root; base: folder the source's relative links start from.
// Internal docs (business, audits, roadmap, design-brief, parity, acceptance) are never listed here.
const fr = (name) => ({ src: `docs/${name}.md`, base: "docs" });
const en = (name) => ({ src: `docs/${name}.md`, base: "docs" });
const tr = (lang, name) => ({ src: `apps/site/docs/${lang}/${name}.md`, base: "docs" });

// Internal lines to remove everywhere (design status, batch numbers, study reference).
const INTERNAL = [/^Statut ?:/, /^Status:/, /^Référence étudiée/, /^Reference studied/];
const CLEAN = [
  [/ ?\((?:lot \d|contrôle U2|U2|lot U2|U3, étape 1)\)/gi, ""],
  [/ ?\((?:batch \d|U2 check|U3, step 1)\)/gi, ""],
  [/Lot \d : /g, ""],
  [/ \(étape 2 du plan\)/g, ""],
  [/, et le plan du lot U3\./, "."],
];

export const DOC_GROUPS = [
  { id: "start", pages: [
    { slug: "introduction", en: { src: "apps/site/docs/en/introduction.md", base: "" }, fr: { src: "apps/site/docs/fr/introduction.md", base: "" } },
    { slug: "install", en: tr("en", "install"), fr: fr("install"), drop: ["Preuve d'installation", "Installation proof"] },
    { slug: "first-run", en: tr("en", "first-run"), fr: tr("fr", "first-run") },
    { slug: "import-timon-t3-code", en: tr("en", "import-timon-t3-code"), fr: tr("fr", "import-timon-t3-code") },
    { slug: "remote-access", en: tr("en", "remote-access"), fr: fr("remote-access"), drop: ["Preuve", "Proof"] },
    { slug: "desktop", en: tr("en", "desktop"), fr: fr("desktop"), drop: ["Signature (plus tard)", "Signing (later)"] },
  ] },
  { id: "use", pages: [
    { slug: "using", en: tr("en", "using"), fr: tr("fr", "using") },
    { slug: "computer-control", en: tr("en", "computer-control"), fr: tr("fr", "computer-control") },
    { slug: "voice-assistant", en: tr("en", "voice-assistant"), fr: tr("fr", "voice-assistant") },
    { slug: "agent-memory", en: en("agent-memory"), fr: tr("fr", "agent-memory") },
    { slug: "agent-identities", en: en("agent-identities"), fr: tr("fr", "agent-identities") },
    { slug: "agent-map", en: tr("en", "agent-map"), fr: tr("fr", "agent-map") },
    { slug: "telegram", en: tr("en", "telegram"), fr: tr("fr", "telegram") },
    { slug: "notes-import", en: tr("en", "notes-import"), fr: fr("notes-import") },
    { slug: "groceries", en: tr("en", "groceries"), fr: fr("groceries"), drop: ["Vérifications", "Checks"] },
    { slug: "native-auth", en: tr("en", "native-auth"), fr: fr("native-auth"), drop: ["Téléchargements et état réel", "Downloads and actual status"] },
    // French files arrive with the release translations; until then the English page shows with a banner.
    { slug: "chrome-extension", en: tr("en", "chrome-extension"), fr: tr("fr", "chrome-extension") },
    { slug: "chrome-extension-privacy", en: tr("en", "chrome-extension-privacy"), fr: tr("fr", "chrome-extension-privacy") },
  ] },
  { id: "admin", pages: [
    { slug: "securite-multi-utilisateurs", en: tr("en", "securite-multi-utilisateurs"), fr: fr("securite-multi-utilisateurs"), drop: ["Plan U3", "U3 plan"] },
    { slug: "backups", en: tr("en", "backups"), fr: tr("fr", "backups") },
    { slug: "updates", en: tr("en", "updates"), fr: tr("fr", "updates") },
    { slug: "configuration", en: tr("en", "configuration"), fr: tr("fr", "configuration") },
    { slug: "noyau-json", en: tr("en", "noyau-json"), fr: fr("noyau-json") },
  ] },
  { id: "develop", pages: [
    { slug: "api", en: tr("en", "api"), fr: tr("fr", "api") },
    { slug: "gateway", en: tr("en", "gateway"), fr: fr("gateway"), drop: ["Tests"] },
    { slug: "plugins-guide", en: tr("en", "plugins-guide"), fr: fr("plugins-guide") },
    { slug: "contributing", en: { src: "CONTRIBUTING.md", base: "" }, fr: { src: "apps/site/docs/fr/contributing.md", base: "" } },
    { slug: "android-build", en: tr("en", "android-build"), fr: fr("android-build") },
    { slug: "ios-build", en: tr("en", "ios-build"), fr: fr("ios-build") },
  ] },
  { id: "faq", pages: [
    { slug: "faq", en: tr("en", "faq"), fr: tr("fr", "faq") },
    { slug: "why-noyau", en: en("why-noyau"), fr: tr("fr", "why-noyau") },
  ] },
];

// Removes the listed sections (## or ### heading and everything up to the next heading of the same or higher level),
// without mistaking a "#" comment in a code block for a heading.
export function cleanDoc(text, drop = []) {
  const out = [];
  let fence = false;
  let skip = 0;
  for (const line of text.replace(/\r/g, "").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = !fence && line.match(/^(#{1,6}) (.*)$/);
    if (heading) {
      const level = heading[1].length;
      if (skip && level <= skip) skip = 0;
      if (!skip && drop.some((title) => heading[2].trim().toLowerCase().startsWith(title.toLowerCase()))) skip = level;
    }
    if (skip) continue;
    if (!fence && INTERNAL.some((pattern) => pattern.test(line))) continue;
    out.push(fence ? line : CLEAN.reduce((value, [pattern, by]) => value.replace(pattern, by), line));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
