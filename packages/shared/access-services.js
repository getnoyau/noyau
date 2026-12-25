// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Services whose API key an agent can create in the founder's own Chrome. One entry per service: where, which rights, what
// stays with the founder. A playbook access names one with `create`, a plugin connection too. Checked on the date in `checkedAt`.
const t = (en, fr, es, de) => ({ en, fr, es, de });

export const ACCESS_SERVICES = {
  zernio: {
    id: "zernio", name: "Zernio", entry: "Zernio", field: "ZERNIO_API_KEY", verify: "zernio", checkedAt: "2026-12-25",
    url: "https://zernio.com/dashboard/api-keys", revokeUrl: "https://zernio.com/dashboard/api-keys",
    founder: [
      t("Sign in to Zernio, or sign up: free for 2 social accounts, no card", "Te connecter à Zernio, ou créer un compte : gratuit pour 2 comptes sociaux, sans carte", "Iniciar sesión en Zernio o registrarte: gratis para 2 cuentas sociales, sin tarjeta", "Bei Zernio anmelden oder registrieren: kostenlos für 2 Social-Konten, ohne Karte"),
      t("Solve a captcha or enter a code, if Zernio asks for one", "Résoudre un captcha ou saisir un code, si Zernio en demande un", "Resolver un captcha o introducir un código, si Zernio lo pide", "Ein Captcha lösen oder einen Code eingeben, falls Zernio danach fragt"),
    ],
    agent: [
      t("Creates one key that reads your figures and schedules your posts", "Crée une clé qui lit tes chiffres et programme tes publications", "Crea una clave que lee tus cifras y programa tus publicaciones", "Erstellt einen Schlüssel, der deine Zahlen liest und deine Beiträge plant"),
      t("Stores it in the project's vault without seeing it, then checks it", "La range dans le coffre-fort du projet sans la voir, puis la vérifie", "La guarda en la bóveda del proyecto sin verla y luego la comprueba", "Legt ihn ungesehen im Tresor des Projekts ab und prüft ihn dann"),
    ],
    recipe: [
      "Open the page. If Zernio shows its sign-in or sign-up page, hand over with ask: the founder signs in or signs up themself.",
      "Click \"Create API key\". Name it \"Noyau - <project>\".",
      "Permission: read and write (Noyau reads figures and schedules posts). Profiles: all, unless the page has a profile named after this project.",
      "If the page lets you turn groups of rights off, keep only publishing, analytics, accounts and files. Turn off messages, contacts, engagement, ads, telephony, billing, money, commerce and webhooks. If it does not, go on.",
      "No expiry date, unless the page requires one: then take the longest and say so in your report.",
      "Create it once. Zernio shows the key a single time: save it at once, before any other action.",
    ],
  },
  // Public figures only. Publishing on YouTube needs an OAuth client instead: the youtube-shorts playbook has its agent create it.
  youtube: {
    id: "youtube", name: "YouTube", entry: "YouTube API key", field: "YOUTUBE_API_KEY", verify: "youtube-key", checkedAt: "2026-12-25",
    url: "https://console.cloud.google.com/apis/credentials", revokeUrl: "https://console.cloud.google.com/apis/credentials",
    founder: [
      t("Sign in to Google, with its code if it asks for one", "Te connecter à Google, avec son code s'il en demande un", "Iniciar sesión en Google, con su código si lo pide", "Bei Google anmelden, mit dem Code, falls danach gefragt wird"),
      t("Nothing to pay: the key is free, without a card", "Rien à payer : la clé est gratuite, sans carte", "Nada que pagar: la clave es gratuita, sin tarjeta", "Nichts zu bezahlen: Der Schlüssel ist kostenlos, ohne Karte"),
    ],
    agent: [
      t("Creates a Google Cloud project and a key that only reads YouTube's public figures", "Crée un projet Google Cloud et une clé qui lit seulement les chiffres publics de YouTube", "Crea un proyecto de Google Cloud y una clave que solo lee las cifras públicas de YouTube", "Erstellt ein Google-Cloud-Projekt und einen Schlüssel, der nur die öffentlichen Zahlen von YouTube liest"),
      t("Stores it in the project's vault without seeing it, then checks it", "La range dans le coffre-fort du projet sans la voir, puis la vérifie", "La guarda en la bóveda del proyecto sin verla y luego la comprueba", "Legt ihn ungesehen im Tresor des Projekts ab und prüft ihn dann"),
    ],
    recipe: [
      "Open the page. If Google shows a sign-in page, hand over with ask: the founder signs in themself.",
      "Project: use the Google Cloud project named \"Noyau - <project>\" if there is one, otherwise create it, without an organization or a billing account. Never use or change another project.",
      "In that project, open https://console.cloud.google.com/apis/library/youtube.googleapis.com and enable YouTube Data API v3, and no other API.",
      "Back on the credentials page: Create credentials, then API key. Name it \"Noyau - <project>\". API restrictions: YouTube Data API v3 only. Leave the service account box unticked and the application restrictions empty.",
      "Create it, then save the key that the page shows before any other action. A new key can take a few minutes to work: if the check refuses it, wait a minute and check again, for 5 minutes at most.",
    ],
  },
};

/** @param {string} id */
export const accessService = (id) => (typeof id === "string" && Object.hasOwn(ACCESS_SERVICES, id) ? ACCESS_SERVICES[id] : null);

// What a page may show before the founder agrees: no recipe.
export const publicService = ({ id, name, url, revokeUrl, founder, agent }) => ({ id, name, url, revokeUrl, founder, agent });
