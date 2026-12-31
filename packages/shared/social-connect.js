// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The "Connect to Social" stage every brand account playbook ends with: one definition, copied into each file by
// scripts/sync-social-connect.mjs and checked for drift by apps/server/playbooks.test.js.
export const SOCIAL_CONNECT_BOOKS = { "instagram-account": "Instagram", "tiktok-account": "TikTok", "x-account": "X", "facebook-page": "Facebook", "linkedin-page": "LinkedIn", "youtube-channel": "YouTube" };

const t = (en, fr, es, de) => ({ en, fr, es, de });
const WHEN = { connectSocial: ["yes"] };

export function socialConnect(network, lastStep) {
  return {
    stage: { id: "connect", title: t("Connect to Social", "Connexion à Social", "Conexión a Social", "Mit Social verbinden") },
    setting: {
      id: "connectSocial", type: "choice", recommend: "yes",
      question: t("Connect this account to Social when it is ready?", "Connecter ce compte à Social une fois prêt ?", "¿Conectar esta cuenta a Social cuando esté lista?", "Dieses Konto mit Social verbinden, sobald es fertig ist?"),
      why: t("Social can then read the account and schedule posts for this project, without you setting up any API yourself.", "Social peut alors lire le compte et programmer des publications pour ce projet, sans que tu configures la moindre API.", "Así Social puede leer la cuenta y programar publicaciones para este proyecto, sin que configures ninguna API.", "So kann Social das Konto lesen und Beiträge für dieses Projekt planen, ohne dass du selbst eine API einrichtest."),
      options: [
        { id: "yes", label: t("Yes, connect it through Zernio", "Oui, connecte-le via Zernio", "Sí, conéctala con Zernio", "Ja, über Zernio verbinden") },
        { id: "no", label: t("No, leave it unconnected", "Non, ne le connecte pas", "No, déjala sin conectar", "Nein, nicht verbinden") },
      ],
    },
    access: {
      id: "zernio", service: "Zernio", verify: "zernio", create: "zernio", optional: true, when: WHEN, url: "https://zernio.com/dashboard/api-keys", revokeUrl: "https://zernio.com/dashboard/api-keys",
      title: t("Zernio API key", "Clé API Zernio", "Clave API de Zernio", "Zernio-API-Schlüssel"),
      scopes: [
        t("Sign up or sign in at zernio.com (free plan, no card)", "Créer un compte ou te connecter sur zernio.com (offre gratuite, sans carte)", "Crear una cuenta o iniciar sesión en zernio.com (plan gratuito, sin tarjeta)", "Auf zernio.com ein Konto erstellen oder anmelden (kostenloser Plan, ohne Karte)"),
        t("Dashboard > API keys > Create API key (read and write), then paste it here: Zernio shows it once", "Dashboard > API keys > Create API key (lecture et écriture), puis la coller ici : Zernio ne la montre qu'une fois", "Dashboard > API keys > Create API key (lectura y escritura) y pegarla aquí: Zernio la muestra una sola vez", "Dashboard > API keys > Create API key (Lesen und Schreiben) und hier einfügen: Zernio zeigt ihn nur einmal"),
      ],
      tips: t("Skipped when this project already has a Zernio key in its vault.", "Ignoré si ce projet a déjà une clé Zernio dans son coffre-fort.", "Se omite si este proyecto ya tiene una clave de Zernio en su bóveda.", "Entfällt, wenn dieses Projekt bereits einen Zernio-Schlüssel im Tresor hat."),
      fields: [{ name: "ZERNIO_API_KEY", label: t("API key", "Clé API", "Clave API", "API-Schlüssel") }],
    },
    steps: [
      { id: "zernio-key", kind: "access", stage: "connect", access: "zernio", when: WHEN, title: t("Zernio access", "Accès Zernio", "Acceso a Zernio", "Zernio-Zugang") },
      { id: "social-route", kind: "auto", check: "text", stage: "connect", lane: "social", needs: [lastStep], when: WHEN,
        title: t(`Choose the Social route for ${network}`, `Choisir la voie Social pour ${network}`, `Elegir la vía de Social para ${network}`, `Social-Weg für ${network} wählen`),
        detail: t("The agent makes sure Social is installed and will use Zernio for this account.", "L'agent vérifie que Social est installé et utilisera Zernio pour ce compte.", "El agente comprueba que Social está instalado y usará Zernio para esta cuenta.", "Der Agent stellt sicher, dass Social installiert ist, und nutzt Zernio für dieses Konto."),
        brief: t(
          `Check that the Social plugin is installed (node scripts/noyau-agent.mjs plugins list; install it if missing). Use Zernio, which Social supports for ${network}: the account you just created is the one to link. Do not ask the founder anything here.`,
          `Vérifie que le plugin Social est installé (node scripts/noyau-agent.mjs plugins list ; installe-le s'il manque). Utilise Zernio, que Social gère pour ${network} : le compte qui vient d'être créé est celui à relier. Ne demande rien au fondateur ici.`,
          `Comprueba que el plugin Social está instalado (node scripts/noyau-agent.mjs plugins list; instálalo si falta). Usa Zernio, que Social admite para ${network}: la cuenta recién creada es la que hay que enlazar. No pidas nada al fundador aquí.`,
          `Prüfe, dass das Social-Plugin installiert ist (node scripts/noyau-agent.mjs plugins list; installiere es, falls es fehlt). Nutze Zernio, das Social für ${network} unterstützt: Das gerade erstellte Konto wird verknüpft. Frage hier den Gründer nichts.`) },
      { id: "zernio-account", kind: "founder", stage: "connect", needs: ["social-route", "zernio-key"], when: WHEN, minutes: 2, url: "https://zernio.com",
        title: t(`Authorize the ${network} account in Zernio`, `Autoriser le compte ${network} dans Zernio`, `Autorizar la cuenta de ${network} en Zernio`, `${network}-Konto in Zernio autorisieren`),
        detail: t(
          `Zernio > Accounts > Connect > ${network}: sign in to the account and accept the permissions (the sign-in and any code stay yours). Nothing else to copy.`,
          `Zernio > Comptes > Connecter > ${network} : connecte-toi au compte et accepte les autorisations (la connexion et les éventuels codes restent à toi). Rien d'autre à copier.`,
          `Zernio > Cuentas > Conectar > ${network}: inicia sesión en la cuenta y acepta los permisos (el inicio de sesión y los códigos son tuyos). No hay nada más que copiar.`,
          `Zernio > Konten > Verbinden > ${network}: Melde dich beim Konto an und akzeptiere die Berechtigungen (Anmeldung und Codes bleiben bei dir). Sonst ist nichts zu kopieren.`) },
      { id: "social-link", kind: "auto", check: "text", stage: "connect", lane: "social", needs: ["zernio-account"], when: WHEN, access: "zernio",
        title: t("Link Zernio in Social for this project", "Relier Zernio dans Social pour ce projet", "Enlazar Zernio en Social para este proyecto", "Zernio in Social für dieses Projekt verknüpfen"),
        detail: t("The agent gives the key to Social. You approve it on a card, and the agent never sees it.", "L'agent donne la clé à Social. Tu l'approuves sur une carte, et l'agent ne la voit jamais.", "El agente entrega la clave a Social. Tú lo apruebas en una tarjeta y el agente nunca la ve.", "Der Agent gibt den Schlüssel an Social. Du stimmst auf einer Karte zu, und der Agent sieht ihn nie."),
        brief: t(
          "Run node scripts/noyau-agent.mjs plugins connect noyau-social zernio --vault <entry> ZERNIO_API_KEY --project <this project>: it goes through the connection request, so the owner approves on the card and the agent never sees the key. If the key is not in the vault, run vault request Zernio ZERNIO_API_KEY first: the founder types it in Noyau, never in chat.",
          "Lance node scripts/noyau-agent.mjs plugins connect noyau-social zernio --vault <entrée> ZERNIO_API_KEY --project <ce projet> : la demande de connexion passe par la carte d'accord du propriétaire, l'agent ne voit jamais la clé. Si la clé n'est pas dans le coffre-fort, lance d'abord vault request Zernio ZERNIO_API_KEY : le fondateur la saisit dans Noyau, jamais dans le chat.",
          "Ejecuta node scripts/noyau-agent.mjs plugins connect noyau-social zernio --vault <entrada> ZERNIO_API_KEY --project <este proyecto>: la solicitud de conexión pasa por la tarjeta de aprobación del propietario y el agente nunca ve la clave. Si la clave no está en la bóveda, ejecuta antes vault request Zernio ZERNIO_API_KEY: el fundador la escribe en Noyau, nunca en el chat.",
          "Führe node scripts/noyau-agent.mjs plugins connect noyau-social zernio --vault <Eintrag> ZERNIO_API_KEY --project <dieses Projekt> aus: Die Verbindungsanfrage läuft über die Freigabekarte des Eigentümers, der Agent sieht den Schlüssel nie. Fehlt der Schlüssel im Tresor, starte zuerst vault request Zernio ZERNIO_API_KEY: Der Gründer gibt ihn in Noyau ein, nie im Chat.") },
      { id: "social-verify", kind: "auto", check: "text", stage: "connect", lane: "social", needs: ["social-link"], when: WHEN,
        title: t(`Check that Social reads the ${network} account`, `Vérifier que Social lit le compte ${network}`, `Comprobar que Social lee la cuenta de ${network}`, `Prüfen, dass Social das ${network}-Konto liest`),
        detail: t(
          `Open the project in Social and confirm the ${network} account is listed and its figures appear. If not, say what is missing and retry the link; report the result to the founder in one line.`,
          `Ouvre le projet dans Social et confirme que le compte ${network} apparaît avec ses chiffres. Sinon, dis ce qui manque et relance la liaison ; donne le résultat au fondateur en une ligne.`,
          `Abre el proyecto en Social y confirma que la cuenta de ${network} aparece con sus cifras. Si no, di qué falta y reintenta el enlace; informa del resultado al fundador en una línea.`,
          `Öffne das Projekt in Social und bestätige, dass das ${network}-Konto mit seinen Zahlen erscheint. Falls nicht, nenne, was fehlt, und wiederhole die Verknüpfung; melde das Ergebnis dem Gründer in einer Zeile.`) },
    ],
  };
}

// The book with the stage added or refreshed (idempotent): everything the stage owns is replaced, nothing else touched.
export function withSocialConnect(book, network) {
  const owned = (item) => item.id === "connect" || item.id === "connectSocial" || item.id === "zernio";
  const kept = book.steps.filter((step) => step.stage !== "connect");
  const part = socialConnect(network, kept.at(-1).id);
  return {
    ...book,
    services: [...new Set([...(book.services || []), "zernio"])].sort(),
    stages: [...book.stages.filter((item) => !owned(item)), part.stage],
    settings: [...(book.settings || []).filter((item) => !owned(item)), part.setting],
    access: [...(book.access || []).filter((item) => !owned(item)), part.access],
    steps: [...kept, ...part.steps],
  };
}
