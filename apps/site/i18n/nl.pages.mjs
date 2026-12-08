// SPDX-License-Identifier: AGPL-3.0-only
// Dutch copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "Plugins",
    title: "Plugins · Noyau",
    description: "Breid Noyau uit met ondertekende communityplugins: een met Ed25519 geverifieerde catalogus, vastgepinde Git-commits, expliciete permissies en een open TypeScript/JS-SDK.",
    eyebrow: "Plugin-ecosysteem",
    h1: "Breid Noyau uit met ondertekende communityplugins.",
    lead: "Voeg eigen panelen, projecttabs, agenttools, workflow-hooks en externe integraties toe — geverifieerd met Ed25519-handtekeningen en expliciete permissies voordat er iets wordt geïnstalleerd.",
    ctaPrimary: "Bouw een plugin",
    ctaSecondary: "Bekijk het register op GitHub",
    trustTitle: "Ontworpen met security voorop",
    trust: [
      ["Met Ed25519 ondertekende index", "Noyau controleert index.json.sig met zijn ingebouwde publieke sleutel voordat er ook maar één plugin wordt aangeboden."],
      ["Vastgepinde, onveranderlijke commits", "Elke versie verwijst naar een commit-hash van 40 tekens — nooit naar een branch die verschuift."],
      ["Expliciete permissies", "Notities, bestanden, netwerkhosts en tools staan in noyau-plugin.json en worden vóór installatie getoond."],
      ["Alleen broncode, volledig controleerbaar", "Geen ondoorzichtige binaries of geminificeerde blobs: elk bestand is leesbare broncode, gecontroleerd in CI."],
    ],
    catalogTitle: "Wat plugins kunnen toevoegen",
    catalogLead: "Installeer via Administration › Plugins › Install › Noyau catalogue, of rechtstreeks vanuit elke Git-repository.",
    buildTitle: "Publiceer een plugin in 3 stappen",
    buildLead: "Begin met het officiële voorbeeld, valideer lokaal en open een pull request naar de ondertekende catalogus.",
    steps: [
      [
        "Opzetten & valideren",
        "Begin met examples/plugins/hello, declareer je permissies in noyau-plugin.json en voer npx noyau-plugin validate uit.",
      ],
      ["Live testen in Noyau", "Installeer je Git-repository rechtstreeks via Administration › Plugins › Install › Git om op je eigen machine te testen."],
      [
        "Publiceren in de ondertekende catalogus",
        "Open een PR in getnoyau/noyau-plugins met je vastgepinde commit-hash van 40 tekens. CI controleert en ondertekent de index automatisch.",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "Contact · Noyau",
    description: "Neem contact op met het Noyau-team voor Enterprise-licenties, uitrol van OIDC SSO, supportcontracten, white-label of de wachtlijst voor Noyau Connect.",
    eyebrow: "Contact",
    h1: "Praat met het Noyau-team.",
    lead: "Enterprise-licenties, teamuitrol met OIDC SSO & sandbox, SLA-support of de wachtlijst voor Noyau Connect — we antwoorden je persoonlijk.",
    whyTitle: "Waarom teams kiezen voor Noyau Enterprise",
    why: [
      ["Standaard OIDC SSO & Passkeys", "Werkt direct met Authentik, Keycloak, Okta, Microsoft Entra ID of Google Workspace."],
      ["Linux bwrap-sandbox & auditlog", "Isoleer de agents van elk lid op je eigen Linux-servers, met een onveranderlijk admin-auditlog."],
      [
        "Geen cloud-lock-in, geen toeslag per seat",
        "Self-hosted op je eigen infrastructuur, met je eigen Claude, Codex, Gemini of lokale Ollama-modellen.",
      ],
      ["Commerciële licentie & SLA-support", "Hef de AGPL-netwerkverplichtingen op, voeg white-label branding toe en krijg directe support van onze engineers."],
    ],
    form: {
      topic: "Onderwerp",
      topics: [
        ["enterprise", "Enterprise (licenties, SSO, support, white-label)"],
        ["waitlist", "Wachtlijst Noyau Connect"],
        ["support", "Technische vraag / uitrol"],
        ["other", "Overige vraag"],
      ],
      name: "Volledige naam",
      email: "Zakelijk e-mailadres",
      company: "Bedrijf / organisatie",
      teamSize: "Teamgrootte",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "Waarmee kunnen we je helpen?",
      placeholder: "Vertel ons over je team, je identity provider (Okta, Entra, Keycloak…) of je uitroldoelen.",
      submit: "Bericht versturen",
      sending: "Versturen…",
      success: "Bericht ontvangen. We antwoorden je snel per e-mail.",
    },
  },
};
