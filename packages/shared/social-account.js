// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Brand account playbooks (Instagram, TikTok, YouTube, X): network rules, the prerequisite form, and the plan agents follow.
// Pure and shared: the server validates with it, the browser renders the form from it, the CLI prints the plan.

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Limits as each network documents them for new accounts (2026). Sizes are the upload sizes, not the display sizes.
export const NETWORKS = {
  instagram: {
    label: "Instagram", signupUrl: "https://www.instagram.com/accounts/emailsignup/", profileUrl: "https://www.instagram.com/{handle}/", settingsUrl: "https://www.instagram.com/accounts/edit/",
    handle: { min: 1, max: 30, chars: /^[a-z0-9._]+$/, edge: /^[^.].*[^.]$|^[^.]$/, noDoubleDot: true },
    nameMax: 30, bioMax: 150,
    avatar: { width: 1080, height: 1080 }, banner: null,
    profile: ["name", "bio", "avatar", "link", "category", "privacy"],
    // Avatar is shown in a circle: keep the logo inside the inner 80%.
    avatarSafe: 0.8,
  },
  tiktok: {
    label: "TikTok", signupUrl: "https://www.tiktok.com/signup/phone-or-email/email", profileUrl: "https://www.tiktok.com/@{handle}", settingsUrl: "https://www.tiktok.com/setting",
    handle: { min: 2, max: 24, chars: /^[a-z0-9._]+$/, edge: /[^.]$/, noDoubleDot: false },
    nameMax: 30, bioMax: 80,
    avatar: { width: 720, height: 720 }, banner: null,
    profile: ["name", "bio", "avatar", "link", "category", "privacy"],
    avatarSafe: 0.8,
  },
  youtube: {
    label: "YouTube", signupUrl: "https://www.youtube.com/create_channel", profileUrl: "https://www.youtube.com/@{handle}", settingsUrl: "https://studio.youtube.com/",
    handle: { min: 3, max: 30, chars: /^[a-z0-9._-]+$/, edge: /^[a-z0-9].*[a-z0-9]$/, noDoubleDot: false },
    nameMax: 50, bioMax: 1000,
    avatar: { width: 800, height: 800 }, banner: { width: 2560, height: 1440, safe: { width: 1546, height: 423 } },
    profile: ["name", "bio", "avatar", "banner", "link"],
    avatarSafe: 0.8,
    // Free handles answer 404 on their public page, so the check is meaningful here.
    publicCheck: true,
  },
  x: {
    label: "X", signupUrl: "https://x.com/i/flow/signup", profileUrl: "https://x.com/{handle}", settingsUrl: "https://x.com/settings/profile",
    handle: { min: 5, max: 15, chars: /^[a-z0-9_]+$/, edge: null, noDoubleDot: false },
    nameMax: 50, bioMax: 160,
    // The profile picture covers the header's lower left on every device.
    avatar: { width: 400, height: 400 }, banner: { width: 1500, height: 500, safe: { width: 1500, height: 360 }, overlap: { x: 40, y: 330, width: 340, height: 170 } },
    profile: ["name", "bio", "avatar", "banner", "link", "category"],
    avatarSafe: 0.8,
  },
  // A Page, managed from a personal account: the "handle" is the page's username.
  facebook: {
    label: "Facebook", page: true, signupUrl: "https://www.facebook.com/pages/create", profileUrl: "https://www.facebook.com/{handle}", settingsUrl: "https://www.facebook.com/pages/?category=your_pages",
    handle: { min: 5, max: 50, chars: /^[a-z0-9.]+$/, edge: /^[a-z0-9].*[a-z0-9]$/, noDoubleDot: true },
    nameMax: 75, bioMax: 255,
    // Cover: desktop shows 1640x624 at 2x, phones crop the sides to about 16:9.
    avatar: { width: 720, height: 720 }, banner: { width: 1640, height: 624, safe: { width: 1100, height: 520 } },
    profile: ["name", "bio", "avatar", "banner", "link", "category"],
    avatarSafe: 0.8,
  },
  // A company Page, managed from a personal account: the "handle" is the page's public URL.
  linkedin: {
    label: "LinkedIn", page: true, signupUrl: "https://www.linkedin.com/company/setup/new/", profileUrl: "https://www.linkedin.com/company/{handle}/", settingsUrl: "https://www.linkedin.com/company/{handle}/admin/",
    handle: { min: 2, max: 100, chars: /^[a-z0-9-]+$/, edge: /^[a-z0-9].*[a-z0-9]$|^[a-z0-9]$/, noDoubleDot: false },
    // bioMax is the tagline's limit; the About text takes 2,000 characters.
    nameMax: 100, bioMax: 120,
    // The logo covers the cover's lower left.
    avatar: { width: 400, height: 400 }, banner: { width: 1128, height: 191, safe: { width: 900, height: 150 }, overlap: { x: 16, y: 100, width: 140, height: 91 } },
    profile: ["name", "bio", "avatar", "banner", "link", "category"],
    avatarSafe: 0.8,
  },
};

export const TONES = ["friendly", "professional", "playful", "bold"];
export const LANGUAGES = ["en", "fr", "es", "de"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ASSET = /^[\p{L}\p{N}\p{M}_ ./()&+,@-]{1,200}\.(svg|png|jpe?g|webp)$/iu;
const ASSET_MAX = 200;
// Whether the form can store this image path as it is.
export const isAssetPath = (value) => ASSET.test(value) && value.length <= ASSET_MAX && text(value, ASSET_MAX) === value && !value.split("/").includes("..");
// An image of the project's shared files, as the form stores it: this prefix, then the file's name.
export const SHARED_FILES_PREFIX = ".noyau/files/";
// A generated draft kept in the shared files; the last number is added when the name is taken.
export const GENERATED_FILE = /^[a-z]+-(?:avatar|banner)-[1-3]-\d+(?:_\d+)?\.png$/;

// The form shown before launch. A "secret" field never reaches the run: the server writes it to the vault and drops it.
export const ACCOUNT_FORM = [
  { id: "brand", type: "text", label: "Brand name", required: true, min: 2, max: 40, help: "Display name on the profile." },
  { id: "email", type: "email", label: "E-mail for the account", required: true, max: 200, help: "Codes and recovery mails arrive here. Use a brand address you can read." },
  { id: "account", type: "choice", label: "Account", required: false, options: ["new", "existing"], help: "An account already signed in gets no new password." },
  { id: "password", type: "secret", label: "Password", required: false, max: 200, help: "Leave empty: a strong one is generated and saved to the vault, you never type it." },
  { id: "handles", type: "text", label: "Handle wishes", required: false, max: 200, help: "Comma separated, in order of preference. The brand name is tried after them." },
  { id: "bio", type: "textarea", label: "Bio", required: false, max: 500, help: "Shortened to each network's limit, at a word boundary." },
  { id: "tone", type: "choice", label: "Tone", required: false, options: TONES, default: "friendly" },
  { id: "link", type: "url", label: "Link", required: false, max: 300, help: "Website shown on the profile." },
  { id: "avatar", type: "asset", label: "Avatar and banner", required: false, max: 200, default: "docs/brand/logo-dark.svg", help: "An image in the project folder, picked or uploaded. Default: the project logo." },
  // A finished banner (made or generated earlier); empty: drawn from the logo at launch. Shown inside the avatar picker.
  { id: "banner", type: "asset", role: "banner", label: "Banner", required: false, max: 200, help: "A finished banner, fitted to each network's size." },
  { id: "language", type: "choice", label: "Language", required: false, options: LANGUAGES, default: "en" },
];

// A finished image (made by a run, generated, or picked from .noyau/social/<network>/): fitted as it is, never framed as a logo.
const SOCIAL_ASSET = /^\.noyau\/social\/(?!source\/)[^/]+\/[^/]+\.(png|jpe?g|webp|svg)$/i;
export const isFinishedAsset = (source) => SOCIAL_ASSET.test(String(source || "")) || (String(source || "").startsWith(SHARED_FILES_PREFIX) && GENERATED_FILE.test(source.slice(SHARED_FILES_PREFIX.length)));

// Noyau's own brand. The founder's address is never shipped: it is only what they type in the form.
export const PRESETS = {
  noyau: { brand: "Noyau", handles: "getnoyau, noyau, noyauhq", bio: "The command center for your AI agents. Open source, self-hosted.", tone: "friendly", link: "https://getnoyau.com", avatar: "docs/brand/logo-dark.svg", language: "en", accent: "#b8ff5e", background: "#0a0d0c" },
};

export function presetFor(project) {
  const name = text(project?.name, 80).toLowerCase();
  return name === "noyau" || name === "getnoyau" ? PRESETS.noyau : null;
}

// Values the form opens with: the preset when the project is Noyau, else what the project already says about itself.
/**
 * @param {any} [project]
 * @param {{ language?: string }} [options]
 */
export function prefillAccount(project = {}, { language } = {}) {
  const preset = presetFor(project);
  const defaults = Object.fromEntries(ACCOUNT_FORM.filter((field) => field.default !== undefined).map((field) => [field.id, field.default]));
  const own = { brand: text(project.name, 40), link: /^https?:\/\//.test(project.url || "") ? text(project.url, 300) : "", bio: text(project.description, 500) };
  const lang = LANGUAGES.includes(language) ? { language } : {};
  /** @type {Record<string, any>} */
  const out = { ...defaults, ...Object.fromEntries(Object.entries(own).filter(([, value]) => value)), ...lang, ...(preset ? pickForm(preset) : {}) };
  if (project.logo && !preset) out.avatar = project.logo;
  out.email = "";
  return out;
}

const pickForm = (values) => Object.fromEntries(ACCOUNT_FORM.filter((field) => values[field.id] !== undefined).map((field) => [field.id, values[field.id]]));

// { values, secrets, errors }: values are safe to store in the run, secrets go to the vault, errors are per field.
export function validateAccountForm(input = {}, fields = ACCOUNT_FORM) {
  const values = {};
  const secrets = {};
  const errors = {};
  for (const field of fields) {
    const raw = input?.[field.id];
    if (field.type === "secret") {
      const value = typeof raw === "string" ? raw : "";
      if (value && value.length < 12) errors[field.id] = "Use at least 12 characters, or leave it empty to generate one.";
      else if (value.length > field.max) errors[field.id] = `At most ${field.max} characters.`;
      else if (value) secrets[field.id] = value;
      continue;
    }
    const value = field.type === "textarea" ? String(raw ?? "").trim().slice(0, field.max + 1) : text(raw, (field.max || 200) + 1);
    if (!value) {
      if (field.required) errors[field.id] = `${field.label} is required.`;
      else if (field.default !== undefined) values[field.id] = field.default;
      continue;
    }
    if (field.max && value.length > field.max) { errors[field.id] = `At most ${field.max} characters.`; continue; }
    if (field.min && value.length < field.min) { errors[field.id] = `At least ${field.min} characters.`; continue; }
    if (field.type === "email" && !EMAIL.test(value)) { errors[field.id] = "Enter a valid e-mail address."; continue; }
    if (field.type === "url" && !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(value)) { errors[field.id] = "Enter a full link starting with https://."; continue; }
    if (field.type === "asset" && !isAssetPath(value)) { errors[field.id] = "Enter a path in the repository to an SVG, PNG, JPG or WebP file."; continue; }
    if (field.type === "choice" && !list(field.options).includes(value)) { errors[field.id] = "Pick one of the options."; continue; }
    values[field.id] = value;
  }
  return { values, secrets, errors, ok: Object.keys(errors).length === 0 };
}

// Vault entry name: NETWORK_BRAND, the same name the browser's "Save to vault" sheet uses.
export function vaultName(network, brand) {
  const slug = String(brand || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `${network.toUpperCase()}_${slug || "BRAND"}`.slice(0, 64);
}

export function validHandle(network, handle) {
  const rules = NETWORKS[network]?.handle;
  if (!rules) return false;
  const value = String(handle || "");
  return value.length >= rules.min && value.length <= rules.max && rules.chars.test(value)
    && (!rules.edge || rules.edge.test(value)) && !(rules.noDoubleDot && value.includes(".."));
}

const SEPARATOR = { x: "_", linkedin: "-" };
const slugHandle = (value, network) => {
  const base = String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^@+/, "").trim();
  const allowed = { x: /[^a-z0-9_]+/g, youtube: /[^a-z0-9._-]+/g, linkedin: /[^a-z0-9-]+/g, facebook: /[^a-z0-9.]+/g }[network] || /[^a-z0-9._]+/g;
  return base.replace(/\s+/g, SEPARATOR[network] || ".").replace(allowed, "").replace(/^[._-]+|[._-]+$/g, "").slice(0, NETWORKS[network].handle.max);
};

// The founder's wishes first, then brand variants; only handles the network accepts, no duplicates.
export function handleCandidates(network, { brand = "", handles = "" } = {}) {
  if (!NETWORKS[network]) return [];
  const wishes = String(handles || "").split(/[,\n]/).map((item) => slugHandle(item, network)).filter(Boolean);
  const root = slugHandle(String(brand).replace(/\s+/g, ""), network);
  const sep = SEPARATOR[network] || ".";
  const variants = root ? [root, `get${root}`, `${root}app`, `${root}hq`, `${root}${sep}official`, `try${root}`] : [];
  return [...new Set([...wishes, ...variants])].filter((handle) => validHandle(network, handle)).slice(0, 8);
}

// Cut at the last word that fits; never mid-word unless the first word alone is too long.
export function fitText(value, max) {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

export const profileUrl = (network, handle) => NETWORKS[network].profileUrl.replace("{handle}", handle);

// Everything an agent needs to create and configure one account, from the form answers.
export function accountPlan(network, values = {}) {
  const spec = NETWORKS[network];
  if (!spec) throw new Error(`Unknown network: ${network}`);
  const preset = values.brand && text(values.brand, 40).toLowerCase() === "noyau" ? PRESETS.noyau : null;
  const handles = handleCandidates(network, values);
  return {
    network, label: spec.label, brand: text(values.brand, 40), name: fitText(values.brand, spec.nameMax), email: values.email || "",
    vaultName: vaultName(network, values.brand), handles, profileUrl: handles[0] ? profileUrl(network, handles[0]) : null,
    bio: fitText(values.bio, spec.bioMax), bioMax: spec.bioMax, tone: values.tone || "friendly", link: values.link || "", language: values.language || "en",
    assets: {
      source: values.avatar || "docs/brand/logo-dark.svg", bannerSource: spec.banner && values.banner ? values.banner : null, accent: preset?.accent || "#b8ff5e", background: preset?.background || "#0a0d0c",
      avatar: { ...spec.avatar, file: `${network}-avatar.png` }, banner: spec.banner ? { ...spec.banner, file: `${network}-banner.png` } : null,
    },
    signupUrl: spec.signupUrl, settingsUrl: spec.settingsUrl, profile: spec.profile, publicCheck: Boolean(spec.publicCheck), page: Boolean(spec.page),
  };
}

// Sign-up as ordered actions. Fields are found by their visible label. The agent answers the cookie banner and accepts
// the sign-up terms itself; an "ask" is left only for what the founder alone may do: sign-in passwords, captchas, codes.
export function signupActions(plan, { generate = true } = {}) {
  // A Page hangs off a personal account the founder signs in to: no e-mail, password or code here.
  if (plan.page) return [
    { type: "open", url: plan.signupUrl },
    { type: "consent" },
    { type: "ask", reason: `Sign in to ${plan.label} with the personal account that will manage the page (create one with the brand e-mail if needed), then tap Done.` },
    { type: "consent" },
    { type: "fill", field: "name", match: "page name|company name|^name", value: plan.name },
    { type: "fill", field: "handle", match: "public url|user ?name|linkedin\\.com/company", value: plan.handles[0] || "", optional: true },
    { type: "fill", field: "link", match: "website", value: plan.link, optional: true },
    { type: "fill", field: "bio", match: "tagline|bio", value: plan.bio, optional: true },
    { type: "terms" },
    { type: "submit", match: "create|continue|next|agree" },
  ];
  return [
    { type: "open", url: plan.signupUrl },
    { type: "consent" },
    { type: "fill", field: "email", match: "e-?mail", value: plan.email },
    { type: "fill", field: "name", match: "full name|^name|display name", value: plan.name, optional: true },
    { type: "fill", field: "handle", match: "user ?name|handle", value: plan.handles[0] || "", optional: true },
    { type: "secret", field: "password", match: "password", name: plan.vaultName, generate },
    { type: "terms" },
    { type: "submit", match: "sign ?up|next|create|continue|register|agree" },
    { type: "ask", reason: `Solve the ${plan.label} captcha if one shows, then enter the code sent to ${plan.email || "your e-mail"} or by SMS, and tap Done.` },
  ];
}
