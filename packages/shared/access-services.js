// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Services whose API key an agent can create in the founder's own Chrome. One entry per service: where, which rights, what
// stays with the founder. signIn: the networks whose login its pages ask for, and the only sites it may be typed on. A playbook access names one with `create`, a plugin connection too. Checked on the date in `checkedAt`.
const t = (en, fr, es, de) => ({ en, fr, es, de });
// Meta's Facebook Login tokens: EAA for most apps, EAB seen on a recent one (31/12/2026).
export const FACEBOOK_TOKEN = /^EA[A-Z]/;

const STORES = t("Stores it in the project's vault without seeing it, then checks it", "Le range dans le coffre-fort du projet sans le voir, puis le vérifie", "Lo guarda en la bóveda del proyecto sin verlo y luego lo comprueba", "Legt es ungesehen im Tresor des Projekts ab und prüft es dann");
const META_APP = [
  "Open the page. If Facebook shows a sign-in page, or asks to register as a developer with a phone or e-mail code, hand over with ask.",
  "App: one app serves both Facebook and Instagram. Use the one named \"Noyau - <project>\" if there is one; if it lacks the Page permissions, add the use case \"Manage everything on your Page\" to it, and if Meta does not allow that, ask the founder before creating a second app. Otherwise create it with that use case, without a business portfolio unless Meta asks for one. Never open or change another app, and <app-rule>, never start an app review or a business verification. If Meta demands one, stop with fail.",
];

// before: what has to be true before an agent starts, each with how to get it and the official page it comes from. The person
// confirms all of it; nothing starts otherwise. accounts: the accounts the agent will meet, named by the person or "the one signed in".
const META_DEVELOPER = { id: "facebook", url: "https://developers.facebook.com/docs/development/register",
  need: t("A Facebook account that can create and manage the Meta app", "Un compte Facebook qui peut créer et gérer l'application Meta", "Una cuenta de Facebook que pueda crear y gestionar la aplicación de Meta", "Ein Facebook-Konto, das die Meta-App erstellen und verwalten kann"),
  how: t("Create a Facebook account, then register it as a developer on Meta's page: it sends a code by phone and by e-mail.", "Crée un compte Facebook, puis inscris-le comme développeur sur la page de Meta : elle envoie un code par téléphone et par e-mail.", "Crea una cuenta de Facebook y regístrala como desarrollador en la página de Meta: envía un código por teléfono y por correo.", "Erstelle ein Facebook-Konto und registriere es auf der Seite von Meta als Entwickler: Sie sendet einen Code per Telefon und per E-Mail.") };
const META_ALLOW = { id: "allow", url: "https://developers.facebook.com/docs/development/register",
  need: t("You are available to accept Meta's terms and to allow the access", "Tu es disponible pour accepter les conditions de Meta et autoriser l'accès", "Estás disponible para aceptar las condiciones de Meta y autorizar el acceso", "Du bist da, um die Bedingungen von Meta anzunehmen und den Zugriff zu erlauben"),
  how: t("Start when you can stay at the screen for a few minutes: only you can accept the terms and click Allow.", "Lance quand tu peux rester devant l'écran quelques minutes : toi seul peux accepter les conditions et cliquer sur Autoriser.", "Empieza cuando puedas quedarte unos minutos ante la pantalla: solo tú puedes aceptar las condiciones y hacer clic en Permitir.", "Starte, wenn du ein paar Minuten am Bildschirm bleiben kannst: Nur du kannst die Bedingungen annehmen und auf Zulassen klicken.") };
// Last, for a key that may post: a Meta app in development mode shows its posts to its own people only.
const META_LIVE = [
  "Last step, once the key is saved and BEFORE check: an app in development mode shows its posts only to people with a role on it. Look first: if it is already Live, or if the dashboard has no Publish page and no App Mode switch, this app has no modes, so change nothing and report live below. Otherwise read what its Publish (or App Mode) page asks for: privacy policy address, terms of service address, icon, category, data deletion instructions. Use only real pages and files of this project; ask the founder with ask for what is missing, and never write or invent a policy or a statement in their name. Then ask with ask: \"Switch this Meta app to Live, without app review? Posts made while it was in development mode become visible to everyone.\" Switch only after a yes. If Meta asks for an app review or a business verification first, do not start it and leave the app as it is.",
  "Then report what the dashboard shows: <report-app> live, or <report-app> development. If it is not Live, say in your last line what is missing.",
];
const KEY_USES = [
  { id: "figures", label: t("Figures only", "Les chiffres seulement", "Solo las cifras", "Nur die Zahlen"),
    how: t("It reads your figures and cannot publish. To publish anyway, use Buffer (free plan) or Zernio.", "Elle lit tes chiffres et ne peut pas publier. Pour publier quand même, passe par Buffer (offre gratuite) ou Zernio.", "Lee tus cifras y no puede publicar. Para publicar igualmente, usa Buffer (plan gratuito) o Zernio.", "Er liest deine Zahlen und kann nicht veröffentlichen. Zum Veröffentlichen nutze Buffer (kostenloser Plan) oder Zernio.") },
  { id: "posts", label: t("Figures and automatic posts", "Les chiffres et les publications automatiques", "Las cifras y las publicaciones automáticas", "Zahlen und automatische Beiträge"),
    how: t("It also lets Social publish the posts you schedule.", "Elle permet aussi à Social de publier les posts que tu programmes.", "También permite que Social publique las entradas que programes.", "Damit kann Social auch die von dir geplanten Beiträge veröffentlichen.") },
];
// words: what differs in the recipe, for the figures and then for the posts.
const keyChoice = (figures, posts) => ({
  ask: t("What may this key do?", "Que peut faire cette clé ?", "¿Qué puede hacer esta clave?", "Was darf dieser Schlüssel?"),
  options: [
    { ...KEY_USES[0], words: { ...figures, "after-old-app": "and go to the check. Skip the steps below.", "app-rule": "keep a new one in development mode: never publish it" }, steps: [] },
    { ...KEY_USES[1], words: { ...posts, "after-old-app": "then skip the other steps below, but not the one that starts with \"Last step\": do it, and report the app, before the check.", "app-rule": "keep a new one in development mode until the last step, never before" }, steps: META_LIVE },
  ],
});
const account = (id, name) => ({ id, name });

export const ACCESS_SERVICES = {
  zernio: {
    id: "zernio", name: "Zernio", entry: "Zernio", field: "ZERNIO_API_KEY", verify: "zernio", checkedAt: "2026-12-25",
    url: "https://zernio.com/dashboard/api-keys", revokeUrl: "https://zernio.com/dashboard/api-keys",
    before: [
      { id: "zernio", url: "https://docs.zernio.com/quickstart",
        need: t("A Zernio account, or an e-mail address to create one", "Un compte Zernio, ou une adresse e-mail pour en créer un", "Una cuenta de Zernio, o un correo para crearla", "Ein Zernio-Konto oder eine E-Mail-Adresse, um eines zu erstellen"),
        how: t("Sign up on zernio.com: two social accounts are free, a card is asked beyond that.", "Inscris-toi sur zernio.com : deux comptes sociaux sont gratuits, une carte est demandée au-delà.", "Regístrate en zernio.com: dos cuentas sociales son gratis; a partir de ahí pide una tarjeta.", "Registriere dich auf zernio.com: Zwei Social-Konten sind kostenlos, darüber hinaus wird eine Karte verlangt.") },
    ],
    accounts: [account("zernio", "Zernio")],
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
    before: [
      { id: "google", url: "https://developers.google.com/youtube/v3/getting-started",
        need: t("A Google account that you can sign in to", "Un compte Google auquel tu peux te connecter", "Una cuenta de Google en la que puedas iniciar sesión", "Ein Google-Konto, bei dem du dich anmelden kannst"),
        how: t("Create a Google account: it is what opens the Google Cloud console, where the key is made.", "Crée un compte Google : c'est lui qui ouvre la console Google Cloud, où la clé est créée.", "Crea una cuenta de Google: es la que abre la consola de Google Cloud, donde se crea la clave.", "Erstelle ein Google-Konto: Damit öffnest du die Google Cloud Console, in der der Schlüssel entsteht.") },
    ],
    accounts: [account("google", "Google")],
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
    id: "instagram", name: "Instagram", entry: "Instagram access token", field: "INSTAGRAM_INSIGHTS_TOKEN", verify: "instagram-token", shape: /^(?:IG|EA[A-Z])/, checkedAt: "2026-12-29",
    signIn: { facebook: ["facebook.com"], instagram: ["instagram.com"] },
    url: "https://developers.facebook.com/apps", revokeUrl: "https://www.instagram.com/accounts/manage_access/",
    note: t("For your own professional account. With an app created today, the key belongs to your business portfolio and, by Meta's default, does not expire. Meta may require the right to manage messages for it: Noyau never uses it. Meta's terms limit automated use of its site: it could restrict your account, so the choice is yours.", "Pour ton propre compte professionnel. Avec une application créée aujourd'hui, la clé appartient à ton portefeuille business et, par défaut chez Meta, n'expire pas. Meta peut exiger pour elle le droit de gérer les messages : Noyau ne s'en sert jamais. Les conditions de Meta limitent l'usage automatisé de son site : il pourrait restreindre ton compte, à toi de décider.", "Para tu propia cuenta profesional. Con una aplicación creada hoy, la clave pertenece a tu portafolio empresarial y, por defecto en Meta, no caduca. Meta puede exigir para ella el permiso de gestionar mensajes: Noyau nunca lo usa. Las condiciones de Meta limitan el uso automatizado de su sitio: podría restringir tu cuenta, tú decides.", "Für dein eigenes professionelles Konto. Bei einer heute erstellten App gehört der Schlüssel zu deinem Business-Portfolio und läuft nach Metas Voreinstellung nicht ab. Meta kann dafür das Recht zur Nachrichtenverwaltung verlangen: Noyau nutzt es nie. Die Bedingungen von Meta begrenzen die automatisierte Nutzung seiner Website: Dein Konto könnte eingeschränkt werden, du entscheidest."),
    before: [
      META_DEVELOPER,
      { id: "instagram", url: "https://developers.facebook.com/docs/instagram-platform/create-an-instagram-app/",
        need: t("A professional, public Instagram account that you can sign in to", "Un compte Instagram professionnel et public, auquel tu peux te connecter", "Una cuenta de Instagram profesional y pública en la que puedas iniciar sesión", "Ein professionelles, öffentliches Instagram-Konto, bei dem du dich anmelden kannst"),
        how: t("In Instagram, open Account type and tools, then Switch to professional account. Meta's page asks for that account to be public.", "Dans Instagram, ouvre Type de compte et outils, puis Passer à un compte professionnel. La page de Meta demande que ce compte soit public.", "En Instagram, abre Tipo de cuenta y herramientas y luego Cambiar a cuenta profesional. La página de Meta pide que esa cuenta sea pública.", "Öffne in Instagram Kontotyp und Tools und dann Zu professionellem Konto wechseln. Die Seite von Meta verlangt, dass dieses Konto öffentlich ist.") },
      { id: "portfolio", url: "https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started",
        need: t("A Meta business portfolio where you are an admin, or an older app of yours that already has \"API setup with Instagram login\"", "Un portefeuille business Meta dont tu es administrateur, ou une ancienne application à toi qui a déjà « API setup with Instagram login »", "Un portafolio empresarial de Meta donde seas administrador, o una aplicación antigua tuya que ya tenga «API setup with Instagram login»", "Ein Meta-Business-Portfolio, in dem du Admin bist, oder eine ältere eigene App, die bereits \"API setup with Instagram login\" hat"),
        how: t("Create one at business.facebook.com: an app created today has to belong to it. With such an older app, you need none.", "Crée-le sur business.facebook.com : une application créée aujourd'hui doit lui appartenir. Avec une telle ancienne application, il n'en faut pas.", "Créalo en business.facebook.com: una aplicación creada hoy tiene que pertenecer a él. Con una aplicación antigua así, no hace falta.", "Erstelle es auf business.facebook.com: Eine heute erstellte App muss dazu gehören. Mit einer solchen älteren App brauchst du keines.") },
      META_ALLOW,
    ],
    accounts: [account("facebook", "Facebook"), account("instagram", "Instagram")],
    // What the key may do, asked with the prerequisites and never preselected.
    choice: keyChoice({ "instagram-rights": "instagram_business_basic and instagram_business_manage_insights", "facebook-rights": "instagram_basic and instagram_manage_insights", "unwanted": "comments, publishing, ads, messages" },
      { "instagram-rights": "instagram_business_basic, instagram_business_manage_insights and instagram_business_content_publish", "facebook-rights": "instagram_basic, instagram_manage_insights and instagram_content_publish", "unwanted": "comments, ads, messages" }),
    founder: [
      t("Sign in to Facebook, then to the Instagram account, with their codes", "Te connecter à Facebook, puis au compte Instagram, avec leurs codes", "Iniciar sesión en Facebook y luego en la cuenta de Instagram, con sus códigos", "Bei Facebook und dann beim Instagram-Konto anmelden, mit den Codes"),
      t("Click Allow for this Instagram account", "Cliquer sur Autoriser pour ce compte Instagram", "Hacer clic en Permitir para esta cuenta de Instagram", "Für dieses Instagram-Konto auf Zulassen klicken"),
    ],
    agent: [
      t("Creates a private Meta app, or uses yours, and a token with the rights you choose for this account", "Crée une application Meta privée, ou utilise la tienne, et un jeton avec les droits que tu choisis pour ce compte", "Crea una aplicación privada de Meta, o usa la tuya, y un token con los permisos que elijas para esta cuenta", "Erstellt eine private Meta-App oder nutzt deine, und ein Token mit den Rechten, die du für dieses Konto wählst"),
      STORES,
    ],
    recipe: [
      "Open the page. If Facebook shows a sign-in page, or asks to register as a developer with a phone or e-mail code, hand over with ask.",
      "App: use the one named \"Noyau - <project>\" if there is one, or ask the founder with ask which existing app of theirs to use; otherwise create it: use case \"Manage messaging & content on Instagram\", in the founder's business portfolio (they accept its terms). If that app lacks the Instagram setup, add the use case \"Manage messaging & content on Instagram\" and connect it to the founder's business portfolio. Open no other app, and <app-rule>, never start an app review or a business verification. If Meta demands one, stop with fail.",
      "If the app already shows \"API setup with Instagram login\" (an older app): open it, keep only <instagram-rights> when the page lets you choose, add the account under Generate access tokens (the founder signs in and allows: hand over with ask), press \"Generate token\", save it at once, <after-old-app>",
      "Otherwise open \"API setup with Unified login\". Its step 1 needs a configuration of Facebook Login for Business. If the app lacks that product (\"Generate token\" answers \"Select a configuration in Step 1\"), add it from Dashboard > Available products > Facebook Login for Business > Set up, and ignore \"Get Advanced Access\". Then Create new configuration > Create from template, open Configurations > Edit and go to the end: under Assets keep only \"Instagram accounts\"; under Permissions choose <facebook-rights> (in that list, type the name, press arrow down then Enter), remove every other permission the page lets you remove (<unwanted>), and Save. If instagram_manage_messages cannot be removed, ask the founder with ask before going on: \"Meta requires the right to manage your messages for this key. Noyau never uses it. Go on?\"; without a yes, end with fail.",
      "If the page asks for a redirect URL, ask the founder for an https address of theirs. Set up no webhook and no login button.",
      "Add the Instagram account, professional and public, under Generate access tokens > Add account, or under App roles > Roles > Add People > \"Instagram Tester\". Meta suggests names that look alike: check the one kept. The founder accepts the tester invitation on instagram.com/accounts/manage_access (Tester Invites), signed in to that account: hand over with ask.",
      "Press \"Generate token\". The founder signs in and allows the access: hand over with ask. Check what is chosen there: the right business portfolio (the preselected one may be another) and this Instagram account alone, as the list accepts several.",
      "The token shows a single time, in \"Token generated\": tick \"I understand\" just before saving it, or save-secret answers that it is not a key, and save it before any other action. If a button near the right edge of Meta's page does nothing, zoom the browser out to 80%.",
    ],
  },
  facebook: {
    id: "facebook", name: "Facebook", entry: "Facebook access token", field: "FACEBOOK_INSIGHTS_TOKEN", verify: "facebook-token", shape: FACEBOOK_TOKEN, checkedAt: "2026-12-25",
    signIn: { facebook: ["facebook.com"] },
    url: "https://developers.facebook.com/apps", revokeUrl: "https://www.facebook.com/settings?tab=business_tools",
    note: t("For the Pages you manage. The token lasts about 60 days, then you create another one here. Meta's terms limit automated use of its site: it could restrict your account, so the choice is yours.", "Pour les Pages que tu gères. Le jeton dure environ 60 jours, puis tu en crées un autre ici. Les conditions de Meta limitent l'usage automatisé de son site : il pourrait restreindre ton compte, à toi de décider.", "Para las páginas que administras. El token dura unos 60 días; luego creas otro aquí. Las condiciones de Meta limitan el uso automatizado de su sitio: podría restringir tu cuenta, tú decides.", "Für die Seiten, die du verwaltest. Das Token gilt etwa 60 Tage, danach erstellst du hier ein neues. Die Bedingungen von Meta begrenzen die automatisierte Nutzung seiner Website: Dein Konto könnte eingeschränkt werden, du entscheidest."),
    before: [
      META_DEVELOPER,
      { id: "page", url: "https://www.facebook.com/help/104002523024878",
        need: t("A Facebook Page that this account manages", "Une Page Facebook que ce compte gère", "Una página de Facebook que esta cuenta administre", "Eine Facebook-Seite, die dieses Konto verwaltet"),
        how: t("Create a Page on facebook.com/pages/create, or ask its owner to give this account access to it.", "Crée une Page sur facebook.com/pages/create, ou demande à son propriétaire d'y donner accès à ce compte.", "Crea una página en facebook.com/pages/create, o pide a su propietario que dé acceso a esta cuenta.", "Erstelle eine Seite auf facebook.com/pages/create oder bitte den Inhaber, diesem Konto Zugriff zu geben.") },
      META_ALLOW,
    ],
    accounts: [account("facebook", "Facebook")],
    choice: keyChoice({ "page-rights": "pages_show_list, pages_read_engagement and read_insights" }, { "page-rights": "pages_show_list, pages_read_engagement, read_insights and pages_manage_posts" }),
    founder: [
      t("Sign in to Facebook, with its code", "Te connecter à Facebook, avec son code", "Iniciar sesión en Facebook, con su código", "Bei Facebook anmelden, mit dem Code"),
      t("Choose your Pages and click Allow", "Choisir tes Pages et cliquer sur Autoriser", "Elegir tus páginas y hacer clic en Permitir", "Deine Seiten auswählen und auf Zulassen klicken"),
    ],
    agent: [
      t("Creates a private Meta app, or uses yours, and a token with the rights you choose for your Pages", "Crée une application Meta privée, ou utilise la tienne, et un jeton avec les droits que tu choisis pour tes Pages", "Crea una aplicación privada de Meta, o usa la tuya, y un token con los permisos que elijas para tus páginas", "Erstellt eine private Meta-App oder nutzt deine, und ein Token mit den Rechten, die du für deine Seiten wählst"),
      STORES,
    ],
    recipe: [
      ...META_APP,
      "Open https://developers.facebook.com/tools/explorer, choose that app and User token, and tick exactly <page-rights>.",
      "Click \"Generate Access Token\". The founder chooses the Pages and clicks Allow: hand over with ask.",
      "This first token lasts an hour at most. Open the information icon next to it, then \"Open in Access Token Tool\", and click \"Extend Access Token\" at the bottom of that page. Never copy a token yourself.",
      "The page now shows a new token that lasts about 60 days: save that one, with --selector if the page also shows the first one. The check refuses a token that ends within two days or lacks a permission.",
    ],
  },
  // Threads has its own host and tokens: a token of a tester of a private app, so no app review is sent. Social renews it.
  threads: {
    id: "threads", name: "Threads", entry: "Threads access token", field: "THREADS_ACCESS_TOKEN", verify: "threads-token", checkedAt: "2026-12-31",
    signIn: { facebook: ["facebook.com"], instagram: ["instagram.com"] },
    url: "https://developers.facebook.com/apps", revokeUrl: "https://www.threads.com/settings/account",
    note: t("For your own Threads profile, free. The token lasts 60 days; Social renews its own copy. Meta's terms limit automated use of its site: it could restrict your account, so the choice is yours.", "Pour ton propre profil Threads, gratuit. Le jeton dure 60 jours ; Social renouvelle sa copie. Les conditions de Meta limitent l'usage automatisé de son site : il pourrait restreindre ton compte, à toi de décider.", "Para tu propio perfil de Threads, gratis. El token dura 60 días; Social renueva su copia. Las condiciones de Meta limitan el uso automatizado de su sitio: podría restringir tu cuenta, tú decides.", "Für dein eigenes Threads-Profil, kostenlos. Das Token gilt 60 Tage; Social erneuert seine Kopie. Die Bedingungen von Meta begrenzen die automatisierte Nutzung seiner Website: Dein Konto könnte eingeschränkt werden, du entscheidest."),
    before: [
      META_DEVELOPER,
      { id: "threads", url: "https://help.threads.com/1747515265645443/",
        need: t("A Threads profile that you can sign in to", "Un profil Threads auquel tu peux te connecter", "Un perfil de Threads en el que puedas iniciar sesión", "Ein Threads-Profil, bei dem du dich anmelden kannst"),
        how: t("Open it with your Instagram account, in the Threads app or on threads.com.", "Ouvre-le avec ton compte Instagram, dans l'appli Threads ou sur threads.com.", "Ábrelo con tu cuenta de Instagram, en la app de Threads o en threads.com.", "Lege es mit deinem Instagram-Konto an, in der Threads-App oder auf threads.com.") },
      META_ALLOW,
    ],
    accounts: [account("facebook", "Facebook"), account("threads", "Threads")],
    founder: [
      t("Sign in to Facebook, then to Threads, with their codes", "Te connecter à Facebook, puis à Threads, avec leurs codes", "Iniciar sesión en Facebook y luego en Threads, con sus códigos", "Bei Facebook und dann bei Threads anmelden, mit den Codes"),
      t("Accept the tester invitation in Threads and click Allow", "Accepter l'invitation de testeur dans Threads et cliquer sur Autoriser", "Aceptar la invitación de probador en Threads y hacer clic en Permitir", "Die Tester-Einladung in Threads annehmen und auf Zulassen klicken"),
    ],
    agent: [
      t("Creates a private Meta app, or uses yours, and a token that reads your figures and may post", "Crée une application Meta privée, ou utilise la tienne, et un jeton qui lit tes chiffres et peut publier", "Crea una aplicación privada de Meta, o usa la tuya, y un token que lee tus cifras y puede publicar", "Erstellt eine private Meta-App oder nutzt deine, und ein Token, das deine Zahlen liest und veröffentlichen darf"),
      STORES,
    ],
    recipe: [
      "Open the page. If Facebook shows a sign-in page, or asks to register as a developer with a phone or e-mail code, hand over with ask.",
      "App: use the one named \"Noyau - <project>\" if there is one and it can take the use case \"Access the Threads API\"; if Meta does not allow that, ask the founder before creating a second app. Otherwise create it with that use case. Never open or change another app, keep it in development mode, never start an app review or a business verification. If Meta demands one, stop with fail.",
      "In the use case, keep exactly three permissions: threads_basic, threads_manage_insights and threads_content_publish. Add no reply permission, and no Instagram, Page or business right.",
      "App roles > Roles > Add People > Threads Tester: add this project's Threads account. Meta suggests names that look alike: check the one kept. The founder accepts the invitation in Threads, Account settings > Website permissions: hand over with ask.",
      "Open the Threads use case's Settings and look for the User Token Generator. Press its button beside that account; the founder signs in and allows: hand over with ask. Save the token at once, before any other action, and never copy it yourself. If the page offers no token generator, stop with fail and say so: do not build a sign-in flow and never open the app secret.",
      "Publish nothing, not even as a test. The check refuses a token that ends within two days: that one is short-lived, so stop with fail and say that the page gave a short-lived token.",
    ],
  },
  // The person's own profile only: a company page and post figures need LinkedIn's review, which is never started here.
  linkedin: {
    id: "linkedin", name: "LinkedIn", entry: "LinkedIn access token", field: "LINKEDIN_ACCESS_TOKEN", verify: "linkedin-token", shape: /^AQ/, checkedAt: "2026-12-25",
    signIn: { linkedin: ["linkedin.com"] },
    url: "https://www.linkedin.com/developers/apps", revokeUrl: "https://www.linkedin.com/mypreferences/d/data-sharing-for-permitted-services",
    note: t("It posts on your own profile and reads no figures. The token lasts about 60 days. LinkedIn's rules forbid agents that act on its site: it could restrict your account.", "Il publie sur ton propre profil et ne lit aucun chiffre. Le jeton dure environ 60 jours. Les règles de LinkedIn interdisent les agents qui agissent sur son site : il pourrait restreindre ton compte.", "Publica en tu propio perfil y no lee cifras. El token dura unos 60 días. Las normas de LinkedIn prohíben los agentes que actúan en su sitio: podría restringir tu cuenta.", "Es veröffentlicht in deinem eigenen Profil und liest keine Zahlen. Das Token gilt etwa 60 Tage. LinkedIn verbietet Agenten, die auf seiner Website handeln: Dein Konto könnte eingeschränkt werden."),
    before: [
      { id: "linkedin", url: "https://www.linkedin.com/help/linkedin/answer/a1667239",
        need: t("A LinkedIn account that you can sign in to", "Un compte LinkedIn auquel tu peux te connecter", "Una cuenta de LinkedIn en la que puedas iniciar sesión", "Ein LinkedIn-Konto, bei dem du dich anmelden kannst"),
        how: t("Join LinkedIn with your own name: apps are created from a member account.", "Inscris-toi sur LinkedIn à ton nom : les applications se créent depuis un compte de membre.", "Regístrate en LinkedIn con tu nombre: las aplicaciones se crean desde una cuenta de miembro.", "Melde dich mit deinem Namen bei LinkedIn an: Apps werden von einem Mitgliedskonto aus erstellt.") },
      { id: "page", url: "https://www.linkedin.com/help/linkedin/answer/a543852",
        need: t("A LinkedIn company page that this account manages", "Une page entreprise LinkedIn que ce compte gère", "Una página de empresa de LinkedIn que esta cuenta administre", "Eine LinkedIn-Unternehmensseite, die dieses Konto verwaltet"),
        how: t("The \"LinkedIn company page\" playbook creates it, or create it from LinkedIn's For Business menu.", "Le playbook « Page entreprise LinkedIn » la crée, ou crée-la depuis le menu Pour les entreprises de LinkedIn.", "El playbook «Página de empresa en LinkedIn» la crea, o créala desde el menú Para negocios de LinkedIn.", "Das Playbook \"LinkedIn-Unternehmensseite\" erstellt sie, oder erstelle sie über das LinkedIn-Menü Für Unternehmen.") },
      { id: "app", url: "https://www.linkedin.com/help/linkedin/answer/a1667239",
        need: t("A link to a privacy policy and a square logo for the app", "Un lien vers une politique de confidentialité et un logo carré pour l'application", "Un enlace a una política de privacidad y un logo cuadrado para la aplicación", "Ein Link zu einer Datenschutzerklärung und ein quadratisches Logo für die App"),
        how: t("LinkedIn's app form asks for both: publish a privacy page on your site and have the logo file at hand.", "Le formulaire d'application de LinkedIn demande les deux : publie une page de confidentialité sur ton site et garde le fichier du logo sous la main.", "El formulario de LinkedIn pide ambos: publica una página de privacidad en tu sitio y ten a mano el archivo del logo.", "Das App-Formular von LinkedIn verlangt beides: Veröffentliche eine Datenschutzseite auf deiner Website und halte die Logodatei bereit.") },
    ],
    accounts: [account("linkedin", "LinkedIn")],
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
    before: [
      { id: "x", url: "https://docs.x.com/x-api/getting-started/getting-access",
        need: t("An X account, and you available to accept its developer agreement", "Un compte X, et toi disponible pour accepter son accord développeur", "Una cuenta de X, y tú disponible para aceptar su acuerdo para desarrolladores", "Ein X-Konto, und du bist da, um die Entwicklervereinbarung anzunehmen"),
        how: t("Create an X account. In X's developer console, only you accept the agreement and say how you will use the API.", "Crée un compte X. Dans la console développeur de X, toi seul acceptes l'accord et dis comment tu utiliseras l'API.", "Crea una cuenta de X. En la consola de desarrolladores de X, solo tú aceptas el acuerdo y dices cómo usarás la API.", "Erstelle ein X-Konto. In der Entwicklerkonsole von X nimmst nur du die Vereinbarung an und sagst, wie du die API nutzt.") },
      { id: "credits", url: "https://docs.x.com/x-api/getting-started/pricing",
        need: t("To read figures: credits that you buy in X's console", "Pour lire des chiffres : des crédits que tu achètes dans la console de X", "Para leer cifras: créditos que compras en la consola de X", "Um Zahlen zu lesen: Guthaben, das du in der Konsole von X kaufst"),
        how: t("Buy them yourself in X's developer console, before or after. The agent never pays; without credits the key reads nothing.", "Achète-les toi-même dans la console développeur de X, avant ou après. L'agent ne paie jamais ; sans crédits, la clé ne lit rien.", "Cómpralos tú en la consola de desarrolladores de X, antes o después. El agente nunca paga; sin créditos, la clave no lee nada.", "Kaufe es selbst in der Entwicklerkonsole von X, vorher oder danach. Der Agent bezahlt nie; ohne Guthaben liest der Schlüssel nichts.") },
    ],
    accounts: [account("x", "X")],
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
export const publicService = ({ id, name, url, revokeUrl, note = null, needs = null, founder, agent, before, accounts, choice }) => ({ id, name, url, revokeUrl, note, needs: needs && { playbook: needs.playbook, missing: needs.missing }, founder, agent, before, accounts, ...(choice ? { choice: { ask: choice.ask, options: choice.options.map(({ words, steps, ...option }) => option) } } : {}) });

/** What the key of this vault field looks like, when a page can show other keys next to it. @param {string} field */
export const secretShape = (field) => Object.values(ACCESS_SERVICES).find((service) => service.field === field)?.shape || null;
