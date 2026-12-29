// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Services whose API key an agent can create in the founder's own Chrome. One entry per service: where, which rights, what
// stays with the founder. signIn: the networks whose login its pages ask for, and the only sites it may be typed on. A playbook access names one with `create`, a plugin connection too. Checked on the date in `checkedAt`.
const t = (en, fr, es, de) => ({ en, fr, es, de });

const STORES = t("Stores it in the project's vault without seeing it, then checks it", "Le range dans le coffre-fort du projet sans le voir, puis le vérifie", "Lo guarda en la bóveda del proyecto sin verlo y luego lo comprueba", "Legt es ungesehen im Tresor des Projekts ab und prüft es dann");
const META_APP = [
  "Open the page. If Facebook shows a sign-in page, or asks to register as a developer with a phone or e-mail code, hand over with ask.",
  "App: use the one named \"Noyau - <project>\" if there is one, otherwise create it: use case \"Other\", type Business, no business portfolio. Never open or change another app. Leave it in development mode: never publish it, never start an app review or a business verification. If Meta demands one, stop with fail.",
];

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
    id: "youtube", name: "YouTube", entry: "YouTube API key", field: "YOUTUBE_API_KEY", verify: "youtube-key", shape: /^(?:AIza|AQ)/, checkedAt: "2026-12-25",
    signIn: { youtube: ["accounts.google.com"] },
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
  // Meta: one app per project, in development mode. It reads the accounts of the people on it, so no app review is sent.
  instagram: {
    id: "instagram", name: "Instagram", entry: "Instagram access token", field: "INSTAGRAM_INSIGHTS_TOKEN", verify: "instagram-token", shape: /^IG/, checkedAt: "2026-12-25",
    signIn: { facebook: ["facebook.com"], instagram: ["instagram.com"] },
    url: "https://developers.facebook.com/apps", revokeUrl: "https://www.instagram.com/accounts/manage_access/",
    note: t("Only with a Meta app of yours that already has \"API setup with Instagram login\": Meta does not give it to apps created today, and Noyau cannot make the key with a new app yet. For your own professional account; the token lasts 60 days. Meta's terms limit automated use of its site: it could restrict your account, so the choice is yours.", "Seulement avec une application Meta à toi qui a déjà « API setup with Instagram login » : Meta ne le donne pas aux applications créées aujourd'hui, et Noyau ne sait pas encore créer la clé avec une application neuve. Pour ton propre compte professionnel ; le jeton dure 60 jours. Les conditions de Meta limitent l'usage automatisé de son site : il pourrait restreindre ton compte, à toi de décider.", "Solo con una aplicación de Meta tuya que ya tenga «API setup with Instagram login»: Meta no lo da a las aplicaciones creadas hoy, y Noyau aún no puede crear la clave con una aplicación nueva. Para tu propia cuenta profesional; el token dura 60 días. Las condiciones de Meta limitan el uso automatizado de su sitio: podría restringir tu cuenta, tú decides.", "Nur mit einer eigenen Meta-App, die bereits \"API setup with Instagram login\" hat: Meta gibt das heute erstellten Apps nicht, und mit einer neuen App kann Noyau den Schlüssel noch nicht erstellen. Für dein eigenes professionelles Konto; das Token gilt 60 Tage. Die Bedingungen von Meta begrenzen die automatisierte Nutzung seiner Website: Dein Konto könnte eingeschränkt werden, du entscheidest."),
    founder: [
      t("Sign in to Facebook, then to the Instagram account, with their codes", "Te connecter à Facebook, puis au compte Instagram, avec leurs codes", "Iniciar sesión en Facebook y luego en la cuenta de Instagram, con sus códigos", "Bei Facebook und dann beim Instagram-Konto anmelden, mit den Codes"),
      t("Click Allow for this Instagram account", "Cliquer sur Autoriser pour ce compte Instagram", "Hacer clic en Permitir para esta cuenta de Instagram", "Für dieses Instagram-Konto auf Zulassen klicken"),
    ],
    agent: [
      t("Makes a token for this account's figures in your existing Meta app", "Crée dans ton application Meta existante un jeton pour les chiffres de ce compte", "Crea en tu aplicación de Meta existente un token para las cifras de esta cuenta", "Erstellt in deiner vorhandenen Meta-App ein Token für die Zahlen dieses Kontos"),
      STORES,
    ],
    recipe: [
      "Open the page. If Facebook shows a sign-in page, hand over with ask.",
      "App: never create one for this. Meta does not let newly created apps set up the Instagram API with Instagram login. Use the app named \"Noyau - <project>\" if it has that setup, otherwise ask the founder with ask which existing app of theirs has it. Open no other app, and keep it in development mode: never publish it, never start an app review or a business verification.",
      "If the founder has no such app, or the app says \"API setup with Instagram login\" is not available and points to Unified login: end with fail and say: \"Meta only offers Unified login to this app, and Noyau cannot create that kind of Instagram key yet.\" Change nothing.",
      "In the app, open the Instagram product, then \"API setup with Instagram login\". Permissions: instagram_business_basic and instagram_business_manage_insights, and no other when the page lets you choose.",
      "Generate access tokens: add the Instagram account. It must be professional and public: if it is not, stop with fail and say so. The founder signs in to Instagram and clicks Allow: hand over with ask.",
      "Click \"Generate token\" next to that account. The token shows a single time, sometimes in a window of its own: save it before any other action. Skip webhooks, business login and app review.",
    ],
  },
  facebook: {
    id: "facebook", name: "Facebook", entry: "Facebook access token", field: "FACEBOOK_INSIGHTS_TOKEN", verify: "facebook-token", shape: /^EAA/, checkedAt: "2026-12-25",
    signIn: { facebook: ["facebook.com"] },
    url: "https://developers.facebook.com/apps", revokeUrl: "https://www.facebook.com/settings?tab=business_tools",
    note: t("For the Pages you manage. The token lasts about 60 days, then you create another one here. Meta's terms limit automated use of its site: it could restrict your account, so the choice is yours.", "Pour les Pages que tu gères. Le jeton dure environ 60 jours, puis tu en crées un autre ici. Les conditions de Meta limitent l'usage automatisé de son site : il pourrait restreindre ton compte, à toi de décider.", "Para las páginas que administras. El token dura unos 60 días; luego creas otro aquí. Las condiciones de Meta limitan el uso automatizado de su sitio: podría restringir tu cuenta, tú decides.", "Für die Seiten, die du verwaltest. Das Token gilt etwa 60 Tage, danach erstellst du hier ein neues. Die Bedingungen von Meta begrenzen die automatisierte Nutzung seiner Website: Dein Konto könnte eingeschränkt werden, du entscheidest."),
    founder: [
      t("Sign in to Facebook, with its code", "Te connecter à Facebook, avec son code", "Iniciar sesión en Facebook, con su código", "Bei Facebook anmelden, mit dem Code"),
      t("Choose your Pages and click Allow", "Choisir tes Pages et cliquer sur Autoriser", "Elegir tus páginas y hacer clic en Permitir", "Deine Seiten auswählen und auf Zulassen klicken"),
    ],
    agent: [
      t("Creates a private Meta app and a token that only reads your Pages' figures", "Crée une application Meta privée et un jeton qui lit seulement les chiffres de tes Pages", "Crea una aplicación privada de Meta y un token que solo lee las cifras de tus páginas", "Erstellt eine private Meta-App und ein Token, das nur die Zahlen deiner Seiten liest"),
      STORES,
    ],
    recipe: [
      ...META_APP,
      "Open https://developers.facebook.com/tools/explorer, choose that app and User token, and tick exactly pages_show_list, pages_read_engagement and read_insights.",
      "Click \"Generate Access Token\". The founder chooses the Pages and clicks Allow: hand over with ask.",
      "This first token lasts an hour at most. Open the information icon next to it, then \"Open in Access Token Tool\", and click \"Extend Access Token\" at the bottom of that page. Never copy a token yourself.",
      "The page now shows a new token that lasts about 60 days: save that one, with --selector if the page also shows the first one. The check refuses a token that ends within two days or lacks a permission.",
    ],
  },
  // The person's own profile only: a company page and post figures need LinkedIn's review, which is never started here.
  linkedin: {
    id: "linkedin", name: "LinkedIn", entry: "LinkedIn access token", field: "LINKEDIN_ACCESS_TOKEN", verify: "linkedin-token", shape: /^AQ/, checkedAt: "2026-12-25",
    signIn: { linkedin: ["linkedin.com"] },
    url: "https://www.linkedin.com/developers/apps", revokeUrl: "https://www.linkedin.com/mypreferences/d/data-sharing-for-permitted-services",
    note: t("It posts on your own profile and reads no figures. The token lasts about 60 days. LinkedIn's rules forbid agents that act on its site: it could restrict your account.", "Il publie sur ton propre profil et ne lit aucun chiffre. Le jeton dure environ 60 jours. Les règles de LinkedIn interdisent les agents qui agissent sur son site : il pourrait restreindre ton compte.", "Publica en tu propio perfil y no lee cifras. El token dura unos 60 días. Las normas de LinkedIn prohíben los agentes que actúan en su sitio: podría restringir tu cuenta.", "Es veröffentlicht in deinem eigenen Profil und liest keine Zahlen. Das Token gilt etwa 60 Tage. LinkedIn verbietet Agenten, die auf seiner Website handeln: Dein Konto könnte eingeschränkt werden."),
    founder: [
      t("Sign in to LinkedIn, with its code if it asks for one", "Te connecter à LinkedIn, avec son code s'il en demande un", "Iniciar sesión en LinkedIn, con su código si lo pide", "Bei LinkedIn anmelden, mit dem Code, falls danach gefragt wird"),
      t("Have a company page, accept the API terms and click Allow", "Avoir une page entreprise, accepter les conditions de l'API et cliquer sur Autoriser", "Tener una página de empresa, aceptar las condiciones de la API y hacer clic en Permitir", "Eine Unternehmensseite haben, die API-Bedingungen annehmen und auf Zulassen klicken"),
    ],
    // What the site wants to exist first, and the playbook that creates it.
    needs: {
      playbook: "linkedin-page",
      without: "this LinkedIn account manages no company Page",
      missing: t("This LinkedIn account manages no company page, and LinkedIn asks for one before it gives a token. The \"LinkedIn company page\" playbook creates it, then come back here.", "Ce compte LinkedIn ne gère aucune page entreprise, et LinkedIn en demande une avant de donner un jeton. Le playbook « Page entreprise LinkedIn » la crée, puis reviens ici.", "Esta cuenta de LinkedIn no gestiona ninguna página de empresa, y LinkedIn pide una antes de dar un token. El playbook «Página de empresa en LinkedIn» la crea; luego vuelve aquí.", "Dieses LinkedIn-Konto verwaltet keine Unternehmensseite, und LinkedIn verlangt eine, bevor es ein Token gibt. Das Playbook \"LinkedIn-Unternehmensseite\" erstellt sie, danach kommst du hierher zurück."),
    },
    agent: [
      t("Creates a LinkedIn app and a token that posts on your profile", "Crée une application LinkedIn et un jeton qui publie sur ton profil", "Crea una aplicación de LinkedIn y un token que publica en tu perfil", "Erstellt eine LinkedIn-App und ein Token, das in deinem Profil veröffentlicht"),
      STORES,
    ],
    recipe: [
      "Open the page. If LinkedIn shows a sign-in page or asks for a code, hand over with ask.",
      "App: use the one named \"Noyau - <project>\" if there is one, otherwise create it. It needs a LinkedIn Page that the founder manages: take the one of this project, and ask the founder if you hesitate between several. Never create a Page: if there is none, end with the command given below for that. The logo is a square image of this project; without one, ask the founder for it. The founder accepts the API terms themself: hand over with ask.",
      "Products tab of that app: request \"Share on LinkedIn\" and \"Sign In with LinkedIn using OpenID Connect\", and no other product. The founder accepts their terms. Never start a review, and never verify the Page or the company: if LinkedIn demands it, stop with fail.",
      "Open https://www.linkedin.com/developers/tools/oauth/token-generator, choose that app and tick exactly openid, profile and w_member_social. If the page asks to add its own redirect address to the app, accept.",
      "Request the token. The founder clicks Allow: hand over with ask.",
      "The page shows the access token: save it before any other action. Never publish anything, even as a test.",
    ],
  },
  // The key is free to create, each reading is not: the agent stops before any payment, and the note says so before and after.
  x: {
    id: "x", name: "X", entry: "X API bearer token", field: "X_BEARER_TOKEN", verify: "x-token", shape: /^AAAA/, checkedAt: "2026-12-25",
    signIn: { x: ["x.com", "twitter.com"] },
    url: "https://console.x.com", revokeUrl: "https://console.x.com",
    note: t("Reading figures needs credits that you buy in advance from X: without them, this key reads nothing. The agent never pays. X's rules forbid automated use of its site: it could suspend your account.", "Lire des chiffres demande des crédits que tu achètes d'avance à X : sans eux, cette clé ne lit rien. L'agent ne paie jamais. Les règles de X interdisent l'usage automatisé de son site : il pourrait suspendre ton compte.", "Leer cifras requiere créditos que compras por adelantado a X: sin ellos, esta clave no lee nada. El agente nunca paga. Las normas de X prohíben el uso automatizado de su sitio: podría suspender tu cuenta.", "Zahlen zu lesen kostet Guthaben, das du vorab bei X kaufst: Ohne Guthaben liest dieser Schlüssel nichts. Der Agent bezahlt nie. X verbietet die automatisierte Nutzung seiner Website: Dein Konto könnte gesperrt werden."),
    founder: [
      t("Sign in to X, accept its developer agreement and tell X how you will use the API", "Te connecter à X, accepter son accord développeur et dire à X comment tu utiliseras l'API", "Iniciar sesión en X, aceptar su acuerdo para desarrolladores y decir a X cómo usarás la API", "Bei X anmelden, die Entwicklervereinbarung annehmen und X sagen, wie du die API nutzt"),
      t("Buy credits yourself in X's console, if you want to read figures", "Acheter toi-même des crédits dans la console de X, si tu veux lire des chiffres", "Comprar tú los créditos en la consola de X, si quieres leer cifras", "Selbst Guthaben in der Konsole von X kaufen, wenn du Zahlen lesen willst"),
    ],
    agent: [
      t("Creates an X app and a key that only reads public data", "Crée une application X et une clé qui lit seulement les données publiques", "Crea una aplicación de X y una clave que solo lee datos públicos", "Erstellt eine X-App und einen Schlüssel, der nur öffentliche Daten liest"),
      STORES,
    ],
    recipe: [
      "Open the page. If X shows a sign-in page or asks for a code, hand over with ask. The founder reads and accepts the developer agreement themself: hand over with ask, never tick it.",
      "If X asks how the API will be used, the founder answers, because it is a statement in their name: hand over with ask and propose \"Reads public figures of our own account in our private dashboard. We do not share, sell or republish the data.\" They write it, or their own words. Never fill or change that field yourself.",
      "App: click New App and name it \"Noyau - <project>\". If that app already exists, open it. Never open or change another app.",
      "Credits: ignore the offers to buy some. Never open a purchase, never enter a card, never turn on auto-recharge. If X does not go on without a payment or a card, stop with fail and say: \"X asks for a payment before it gives a key. Reading X needs prepaid credits.\"",
      "X shows several secrets a single time. Save the Bearer Token at once, before any other action: save-secret finds it among them. Leave the others. If the app existed and its Bearer Token is no longer shown, regenerate that one only.",
      "In your last line, also say that this key reads nothing until the founder buys credits in X's console.",
    ],
  },
};

/** @param {string} id */
export const accessService = (id) => (typeof id === "string" && Object.hasOwn(ACCESS_SERVICES, id) ? ACCESS_SERVICES[id] : null);

// What a page may show before the founder agrees: no recipe.
export const publicService = ({ id, name, url, revokeUrl, note = null, needs = null, founder, agent }) => ({ id, name, url, revokeUrl, note, needs: needs && { playbook: needs.playbook, missing: needs.missing }, founder, agent });

/** What the key of this vault field looks like, when a page can show other keys next to it. @param {string} field */
export const secretShape = (field) => Object.values(ACCESS_SERVICES).find((service) => service.field === field)?.shape || null;
