// SPDX-License-Identifier: AGPL-3.0-only
// Italian copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "Plugin",
    title: "Plugin · Noyau",
    description: "Estendi Noyau con plugin della community firmati: catalogo verificato con Ed25519, commit Git fissati, permessi espliciti e un SDK TypeScript/JS aperto.",
    eyebrow: "Ecosistema di plugin",
    h1: "Estendi Noyau con plugin della community firmati.",
    lead: "Aggiungi pannelli personalizzati, schede di progetto, strumenti per gli agenti, hook di workflow e integrazioni esterne, verificati con firme Ed25519 e permessi espliciti prima di qualsiasi installazione.",
    ctaPrimary: "Crea un plugin",
    ctaSecondary: "Sfoglia il registro su GitHub",
    trustTitle: "Progettato per la sicurezza",
    trust: [
      ["Indice firmato Ed25519", "Noyau verifica index.json.sig con la sua chiave pubblica integrata prima di proporre qualsiasi plugin."],
      ["Commit fissati e immutabili", "Ogni versione punta a un hash di commit di 40 caratteri, mai a un branch che si muove."],
      ["Permessi espliciti", "Note, file, host di rete e strumenti sono dichiarati in noyau-plugin.json e mostrati prima dell'installazione."],
      ["Solo sorgenti, verificabili", "Niente binari opachi né blob minificati: ogni file è codice sorgente leggibile, controllato in CI."],
    ],
    catalogTitle: "Cosa possono aggiungere i plugin",
    catalogLead: "Installa da Amministrazione › Plugin › Installa › Catalogo Noyau, oppure direttamente da qualsiasi repository Git.",
    buildTitle: "Pubblica un plugin in 3 passi",
    buildLead: "Parti dall'esempio ufficiale, convalidalo in locale e apri una pull request verso il catalogo firmato.",
    steps: [
      [
        "Crea la base e convalida",
        "Parti da examples/plugins/hello, dichiara i permessi in noyau-plugin.json ed esegui npx noyau-plugin validate.",
      ],
      ["Provalo dal vivo in Noyau", "Installa il tuo repository Git direttamente da Amministrazione › Plugin › Installa › Git per provarlo sulla tua macchina."],
      [
        "Pubblica nel catalogo firmato",
        "Apri una PR in getnoyau/noyau-plugins con l'hash di commit di 40 caratteri fissato. La CI verifica e firma l'indice in automatico.",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "Contattaci · Noyau",
    description: "Contatta il team di Noyau per la licenza Enterprise, il deployment SSO OIDC, i contratti di supporto, le opzioni white label o la lista d'attesa di Noyau Connect.",
    eyebrow: "Contatti",
    h1: "Parla con il team di Noyau.",
    lead: "Licenza Enterprise, deployment per team con SSO OIDC e sandbox, supporto SLA o lista d'attesa di Noyau Connect: rispondiamo direttamente.",
    whyTitle: "Perché i team scelgono Noyau Enterprise",
    why: [
      ["SSO OIDC standard e Passkey", "Si collega subito ad Authentik, Keycloak, Okta, Microsoft Entra ID o Google Workspace."],
      ["Sandbox Linux bwrap e registro di audit", "Isola gli agenti di ogni membro sui tuoi server Linux, con registri di audit amministrativi immutabili."],
      [
        "Zero lock-in cloud, zero rincari per postazione",
        "Self-hosted sulla tua infrastruttura, con i tuoi modelli Claude, Codex, Gemini o Ollama in locale.",
      ],
      ["Licenza commerciale e supporto SLA", "Rimuovi gli obblighi di rete dell'AGPL, aggiungi il white label e ottieni supporto diretto dai nostri ingegneri."],
    ],
    form: {
      topic: "Argomento",
      topics: [
        ["enterprise", "Enterprise (licenza, SSO, supporto, white label)"],
        ["waitlist", "Lista d'attesa Noyau Connect"],
        ["support", "Domanda tecnica / deployment"],
        ["other", "Altra richiesta"],
      ],
      name: "Nome e cognome",
      email: "Email di lavoro",
      company: "Azienda / organizzazione",
      teamSize: "Dimensione del team",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "Come possiamo aiutarti?",
      placeholder: "Raccontaci del tuo team, del tuo identity provider (Okta, Entra, Keycloak…) o dei tuoi obiettivi di deployment.",
      submit: "Invia messaggio",
      sending: "Invio in corso…",
      success: "Messaggio ricevuto. Ti risponderemo presto via email.",
    },
  },
};
