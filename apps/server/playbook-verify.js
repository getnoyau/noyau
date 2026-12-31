// SPDX-License-Identifier: AGPL-3.0-only
// Token checks for the playbook access session: one official API call per provider.
// Values come from the vault and go only to the provider; results carry no secret, only ok/error and a label.
import crypto from "node:crypto";
import { FACEBOOK_TOKEN } from "../../packages/shared/access-services.js";
import { maskText } from "./mission-browser/secret-mask.js";

const TIMEOUT_MS = 12_000;
const b64url = (input) => Buffer.from(input).toString("base64url");

async function call(fetchImpl, url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, ok: response.ok, body };
  } finally { clearTimeout(timer); }
}

const httpError = (provider, result) => {
  const detail = result.body?.errors?.[0]?.message || result.body?.errors?.[0]?.detail || result.body?.error?.message || result.body?.error_description
    || (typeof result.body?.error === "string" ? result.body.error : "") || "";
  return `${provider} : HTTP ${result.status}${detail ? ` · ${String(detail).slice(0, 160)}` : ""}`;
};

// bundleId turns it into an App Store Server API token (In-App Purchase key), which Apple requires to carry "bid".
export function appStoreJwt({ keyId, issuerId, privateKey, bundleId }, now = Date.now()) {
  const header = b64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const iat = Math.floor(now / 1000);
  const payload = b64url(JSON.stringify({ iss: issuerId, iat, exp: iat + 600, aud: "appstoreconnect-v1", ...(bundleId ? { bid: bundleId } : {}) }));
  const signature = crypto.sign("sha256", Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

// The signed assertion only ever goes to Google: token_uri from a pasted JSON is ignored.
const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
export function googleAssertion({ client_email: email, private_key: key }, scope, now = Date.now()) {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const iat = Math.floor(now / 1000);
  const payload = b64url(JSON.stringify({ iss: email, scope, aud: GOOGLE_TOKEN_URI, iat, exp: iat + 3600 }));
  const signature = crypto.sign("sha256", Buffer.from(`${header}.${payload}`), key);
  return `${header}.${payload}.${signature.toString("base64url")}`;
}

const DAY_MS = 86_400_000;
const META_VERSION = "v27.0";
const FACEBOOK_SCOPES = ["pages_show_list", "pages_read_engagement", "read_insights"];
// A business portfolio's Page can be missing from me/accounts, while the token itself still names the Pages that were ticked.
const MAX_PAGES = 25;
function tickedPageIds(granular, scopes) {
  const ids = (Array.isArray(granular) ? granular : []).filter((entry) => scopes.includes(entry?.scope)).flatMap((entry) => (Array.isArray(entry.target_ids) ? entry.target_ids : []));
  // An id goes into an address: digits only.
  return [...new Set(ids.filter((id) => typeof id === "string" && /^[0-9]{1,32}$/.test(id)))];
}
// A limit or a failure of Meta's: it says nothing about the Page.
const metaBusy = ({ status, body }) => status === 429 || status >= 500 || [1, 2, 4, 17, 32, 341, 613].includes(body?.error?.code);

// Codes of Meta's Graph API for a token that is wrong, over or without the right. A limit or a failure of theirs is not a refusal.
const metaRefused = ({ status, body }) => { const code = body?.error?.code; return [3, 10, 102, 190].includes(code) || (code >= 200 && code < 300) || status === 401; };

// Unified login (apps created today): a token of the founder's business portfolio, on graph.facebook.com. Its /me is a system user, not
// an Instagram account: the accounts are the ones shared with it, and one figure read on the first proves the right to read them.
// account: the one the person confirmed, when there is one: it must be among those shared, and it is the one read.
async function instagramUnified(token, fetchImpl, account, publish) {
  const read = (route) => call(fetchImpl, `https://graph.facebook.com/${META_VERSION}/${route}`, { headers: { authorization: `Bearer ${token}` } });
  const refuse = (error) => ({ ok: false, refused: true, error });
  const failed = (result, right) => (result.body?.error?.code === 10 ? refuse(`This token lacks ${right}: add it to the configuration of your app, then make a new token.`)
    : { ok: false, refused: metaRefused(result), error: maskText(httpError("Instagram", result), [token]) });
  const listed = await read("me/assigned_instagram_accounts?fields=id,username&limit=100");
  // 100 is also Meta's answer to a wrong field or version: the code is kept, so that ours is not taken for the person's.
  if (!listed.ok) console.warn(`[access] Instagram account list refused: HTTP ${listed.status}, code ${Number(listed.body?.error?.code) || 0}, subcode ${Number(listed.body?.error?.error_subcode) || 0}`);
  const isFacebookToken = listed.body?.error?.code === 100;
  if (!listed.ok && !isFacebookToken) return failed(listed, "instagram_basic");
  const accounts = listed.ok ? listed.body?.data || [] : [];
  if (!accounts.length) return refuse("This token gives no Instagram account: make it from the app's Instagram setup and share the account when Meta asks.");
  const handle = (value) => String(value || "").trim().replace(/^@/, "").toLowerCase();
  const named = handle(account) ? accounts.find((item) => handle(item.username) === handle(account)) : accounts[0];
  const names = (items) => items.slice(0, 3).map((item) => `@${item.username || item.id}`).join(", ");
  if (!named) return refuse(`This token does not give @${handle(account)}: it gives ${names(accounts)}. Share that account when Meta asks, then make a new token.`);
  const figures = await read(`${encodeURIComponent(named.id)}/insights?metric=reach&period=day&metric_type=total_value`);
  if (!figures.ok) return failed(figures, "instagram_manage_insights");
  return instagramReady(`Instagram · ${names([named, ...accounts.filter((item) => item !== named)])}`, await read(`${encodeURIComponent(named.id)}/${PUBLISHING}`), token, publish, "instagram_content_publish");
}

// Meta answers its publishing limit only to a key that may publish: the right is known without posting anything.
const PUBLISHING = "content_publishing_limit?fields=config,quota_usage";
function instagramReady(label, limit, token, publish, right) {
  const code = Number(limit.body?.error?.code) || 0;
  // 10 and 200-299 are Meta's "no permission". Anything else says nothing about the key.
  const publishes = limit.ok ? true : code === 10 || (code >= 200 && code < 300) ? false : null;
  if (publish && publishes === false) return { ok: false, refused: true, error: `This token cannot publish: add ${right} to the rights of your app, then make a new token.` };
  if (publish && publishes === null) return { ok: false, refused: false, error: maskText(`Could not confirm that this token can publish. ${httpError("Instagram", limit)}`, [token]) };
  const kind = publishes === null ? "" : publishes ? " · figures and posts" : " · figures only";
  return { ok: true, label: `${label}${kind}`, ...(publishes === null ? {} : { publishes }) };
}

const text = (value) => (Buffer.isBuffer(value) ? value.toString("utf8") : String(value ?? "")).trim();
const first = (values, names) => { for (const name of names) if (values[name]) return text(values[name]); return ""; };

// values: { NAME: string | Buffer } from the vault entry (secrets and files). fields: the access item's declared names, by role.
const VERIFIERS = {
  async present(values, item) {
    const missing = (item.fields || []).filter((field) => !field.optional && !text(values[field.name]));
    if (missing.length) return { ok: false, error: `Manquant : ${missing.map((field) => field.name).join(", ")}` };
    return { ok: true, label: "Present (no test API for this service)", formatOnly: true };
  },
  async cloudflare(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://api.cloudflare.com/client/v4/user/tokens/verify", { headers: { authorization: `Bearer ${token}` } });
    if (!result.ok || result.body?.result?.status !== "active") return { ok: false, error: httpError("Cloudflare", result) };
    return { ok: true, label: "Jeton Cloudflare actif" };
  },
  async zernio(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://api.zernio.com/v2/profiles?limit=100", { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
    // refused: the service answered that this key is not valid, unlike a service that is down.
    return result.ok ? { ok: true, label: `Zernio · ${result.body?.data?.length ?? 0} profile(s)` } : { ok: false, refused: result.status === 401, error: maskText(httpError("Zernio", result), [token]) };
  },
  // A key for public data. "Quota used up" is not a refusal: replacing the key would not help.
  async "youtube-key"(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://www.googleapis.com/youtube/v3/i18nLanguages?part=id", { headers: { "x-goog-api-key": token, accept: "application/json" } });
    if (result.ok) return { ok: true, label: "YouTube Data API v3" };
    const { errors, details } = result.body?.error || {};
    const isBusy = [errors, details].flat().some((entry) => /quota|rateLimit/i.test(entry?.reason || ""));
    return { ok: false, refused: !isBusy && [400, 401, 403].includes(result.status), error: maskText(httpError("YouTube", result), [token]) };
  },
  async "instagram-token"(values, item, { fetchImpl, account, publish }) {
    const token = first(values, roleNames(item, "token"));
    // The kind of key says the host: no second one is tried after a refusal.
    if (FACEBOOK_TOKEN.test(token)) return instagramUnified(token, fetchImpl, account, publish);
    const read = (route) => call(fetchImpl, `https://graph.instagram.com/${META_VERSION}/${route}`, { headers: { authorization: `Bearer ${token}` } });
    const result = await read("me?fields=user_id,username");
    // Instagram answers with the account itself or with a list of one.
    const own = [result.body?.data].flat()[0] || result.body;
    if (!result.ok || !own?.username) return { ok: false, refused: metaRefused(result), error: maskText(httpError("Instagram", result), [token]) };
    return instagramReady(`Instagram · @${own.username}`, await read(`${encodeURIComponent(own.user_id || "me")}/${PUBLISHING}`), token, publish, "instagram_business_content_publish");
  },
  // Three things a token can lack: a life longer than an hour, a permission, a Page.
  async "facebook-token"(values, item, { fetchImpl, publish }) {
    const token = first(values, roleNames(item, "token"));
    const read = (route) => call(fetchImpl, `https://graph.facebook.com/${META_VERSION}/${route}`, { headers: { authorization: `Bearer ${token}` } });
    const refuse = (error) => ({ ok: false, refused: true, error });
    const known = await read(`debug_token?input_token=${encodeURIComponent(token)}`);
    if (!known.ok) return { ok: false, refused: metaRefused(known), error: maskText(httpError("Facebook", known), [token]) };
    const { is_valid: isValid, expires_at: endsAt = 0, scopes = [], granular_scopes: granular } = known.body?.data || {};
    if (!isValid) return refuse("Facebook says that this token is no longer valid.");
    if (endsAt && endsAt * 1000 < Date.now() + 2 * DAY_MS) return refuse("This token ends within two days: extend it in the Access Token Tool, then save the new one.");
    const missing = FACEBOOK_SCOPES.filter((scope) => !scopes.includes(scope));
    if (missing.length) return refuse(`This token lacks ${missing.join(", ")}.`);
    const pages = await read("me/accounts?fields=id,name,tasks&limit=100");
    if (!pages.ok) return { ok: false, refused: metaRefused(pages), error: maskText(httpError("Facebook", pages), [token]) };
    let found = pages.body?.data || [];
    const isDirect = !found.length;
    if (isDirect) {
      const ids = tickedPageIds(granular, ["pages_show_list", "pages_read_engagement"]).slice(0, MAX_PAGES);
      // tasks is not a field of a Page: asking for it fails the whole read.
      const reads = await Promise.all(ids.map(async (id) => ({ id, ...(await read(`${id}?fields=id,name,access_token`).catch(() => ({}))) })));
      const seen = reads.filter((page) => page.ok && page.body?.id === page.id && page.body.name);
      // The Page's own key is only looked at as given or not: it is never kept.
      found = seen.filter((page) => page.body.access_token).map(({ id, body }) => ({ id, name: body.name }));
      const busy = found.length ? undefined : reads.find((page) => !page.status || metaBusy(page));
      if (busy) return { ok: false, refused: false, error: maskText(busy.status ? httpError("Facebook", busy) : "Facebook did not answer when its Page was read.", [token]) };
      if (!found.length && seen.length) return refuse(`This token sees ${seen.slice(0, 3).map((page) => page.body.name).join(", ")}, but Facebook does not give it access to the Page: check that your account has full control of it, then make a new token.`);
    }
    const names = found.map((page) => page.name);
    if (!names.length) return refuse("This token gives no Facebook Page: choose the Pages when Facebook asks which ones to allow.");
    // Posting takes the right and, on each Page, the task to create content. Both are read, nothing is posted. A Page whose
    // tasks are not given is "not known"; read directly, a Page only says whether the right was ticked for it.
    const hasRight = scopes.includes("pages_manage_posts");
    const canPost = hasRight ? found.filter((page) => page.tasks?.includes("CREATE_CONTENT")).map((page) => page.name) : [];
    // A right listed without its Pages says nothing about this one: not known.
    const isNamed = (Array.isArray(granular) ? granular : []).some((entry) => entry?.scope === "pages_manage_posts" && Array.isArray(entry.target_ids));
    const targets = tickedPageIds(granular, ["pages_manage_posts"]);
    const isUnknown = hasRight && !canPost.length && found.some((page) => (isDirect ? !isNamed || targets.includes(page.id) : !page.tasks));
    const publishes = canPost.length ? true : isUnknown ? null : false;
    if (publish && !hasRight) return refuse("This token cannot publish: tick pages_manage_posts, then make a new token.");
    if (publish && publishes === false) return refuse(isDirect ? "This token may not post on this Page: tick the Page when Facebook asks about posting, then make a new token." : "This account may not create content on any of these Pages: ask a Page admin for that access.");
    if (publish && publishes === null && !isDirect) return { ok: false, refused: false, error: "Could not confirm that this account may create content on these Pages: Facebook did not say." };
    const notPostable = publishes ? names.filter((name) => !canPost.includes(name)) : [];
    const kind = publishes === null ? (isDirect ? " · figures, posting not confirmed" : "") : !publishes ? " · figures only" : notPostable.length ? ` · figures, posts on ${canPost.slice(0, 3).join(", ")} only` : " · figures and posts";
    const ends = endsAt ? `until ${new Date(endsAt * 1000).toISOString().slice(0, 10)}` : "no end date";
    return { ok: true, label: `Facebook · ${names.slice(0, 3).join(", ")}${kind} · ${ends}`, ...(publishes === null ? {} : { publishes }), ...(notPostable.length ? { notPostable } : {}), ...(endsAt ? { endsAt: endsAt * 1000 } : {}) };
  },
  // Its own host and tokens. Nothing is posted: the right to post is only known as granted or not.
  async "threads-token"(values, item, { fetchImpl, account, publish }) {
    const token = first(values, roleNames(item, "token"));
    const read = (route) => call(fetchImpl, `https://graph.threads.com/v1.0/${route}`, { headers: { authorization: `Bearer ${token}` } });
    const refuse = (error) => ({ ok: false, refused: true, error });
    const failed = (result) => ({ ok: false, refused: metaRefused(result), error: maskText(httpError("Threads", result), [token]) });
    const me = await read("me?fields=id,username");
    if (!me.ok || !me.body?.username) return failed(me);
    const handle = (value) => String(value || "").trim().replace(/^@/, "").toLowerCase();
    if (handle(account) && handle(account) !== handle(me.body.username)) return refuse(`This token gives @${handle(me.body.username)}, not @${handle(account)}: sign in to the right account and make a new token.`);
    const figures = await read("me/threads_insights?metric=followers_count");
    if (!figures.ok) return figures.body?.error?.code === 10 ? refuse("This token lacks threads_manage_insights: add it to your app, then make a new token.") : failed(figures);
    // Only the token's own inspection says when it ends: a one-hour token must not pass for a 60-day one.
    const known = await read(`debug_token?input_token=${encodeURIComponent(token)}`);
    if (!known.ok || !known.body?.data) return failed(known);
    const { is_valid: isValid, expires_at: endsAt = 0, scopes } = known.body.data;
    if (isValid === false) return refuse("Threads says that this token is no longer valid.");
    if (endsAt && endsAt * 1000 < Date.now() + 2 * DAY_MS) return refuse("This token ends within two days, so it is not the long-lived one: make a 60-day token.");
    const lacksRight = Array.isArray(scopes) && !scopes.includes("threads_content_publish");
    if (publish && lacksRight) return refuse("This token cannot publish: add threads_content_publish to your app, then make a new token.");
    const kind = lacksRight ? "figures only" : "figures, posting not confirmed";
    const ends = endsAt ? `until ${new Date(endsAt * 1000).toISOString().slice(0, 10)}` : "no end date";
    return { ok: true, label: `Threads · @${me.body.username} · ${kind} · ${ends}`, ...(lacksRight ? { publishes: false } : {}), ...(endsAt ? { endsAt: endsAt * 1000 } : {}) };
  },
  // The profile only: LinkedIn has no way to ask a token for its rights without the app's secret.
  async "linkedin-token"(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://api.linkedin.com/v2/userinfo", { headers: { authorization: `Bearer ${token}` } });
    return result.ok && result.body?.sub ? { ok: true, label: `LinkedIn · ${result.body.name || "profile"}` } : { ok: false, refused: [401, 403].includes(result.status), error: maskText(httpError("LinkedIn", result), [token]) };
  },
  // Reading the balance tells a wrong key from an account without credits: that key is right, it just reads nothing yet.
  async "x-token"(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://api.x.com/2/usage/credits", { headers: { authorization: `Bearer ${token}` } });
    const balance = Number(result.body?.data?.total_balance ?? 0);
    if (result.ok || result.status === 402) return { ok: true, label: balance > 0 ? `X · $${balance.toFixed(2)} of credits` : "X · no credits: reading needs prepaid credits" };
    return { ok: false, refused: [401, 403].includes(result.status), error: maskText(httpError("X", result), [token]) };
  },
  async github(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://api.github.com/user", { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "noyau-playbooks" } });
    return result.ok ? { ok: true, label: `GitHub · ${result.body.login}` } : { ok: false, error: httpError("GitHub", result) };
  },
  async stripe(values, item, { fetchImpl }) {
    const key = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://api.stripe.com/v1/balance", { headers: { authorization: `Bearer ${key}` } });
    return result.ok ? { ok: true, label: `Stripe · ${result.body.livemode ? "live" : "test"}` } : { ok: false, error: httpError("Stripe", result) };
  },
  async appstore(values, item, { fetchImpl, now }) {
    const privateKey = first(values, roleNames(item, "key"));
    const keyId = first(values, roleNames(item, "keyId"));
    const issuerId = first(values, roleNames(item, "issuerId"));
    if (!privateKey || !keyId || !issuerId) return { ok: false, error: ".p8 key, Key ID and Issuer ID required." };
    let jwt;
    try { jwt = appStoreJwt({ keyId, issuerId, privateKey }, now()); } catch { return { ok: false, error: "Unreadable .p8 key." }; }
    const result = await call(fetchImpl, "https://api.appstoreconnect.apple.com/v1/apps?limit=1", { headers: { authorization: `Bearer ${jwt}` } });
    return result.ok ? { ok: true, label: `App Store Connect · ${result.body?.data?.length ?? 0} app(s) visible(s)` } : { ok: false, error: httpError("App Store Connect", result) };
  },
  // In-App Purchase key (App Store Server API): an unknown sandbox transaction answers 404 once auth passes, 401 otherwise.
  async "appstore-iap"(values, item, { fetchImpl, now }) {
    const privateKey = first(values, roleNames(item, "key"));
    const keyId = first(values, roleNames(item, "keyId"));
    const issuerId = first(values, roleNames(item, "issuerId"));
    const bundleId = first(values, roleNames(item, "bundleId"));
    if (!privateKey || !keyId || !issuerId || !bundleId) return { ok: false, error: ".p8 key, Key ID, Issuer ID and bundle ID required." };
    let jwt;
    try { jwt = appStoreJwt({ keyId, issuerId, privateKey, bundleId }, now()); } catch { return { ok: false, error: "Unreadable .p8 key." }; }
    const result = await call(fetchImpl, "https://api.storekit-sandbox.itunes.apple.com/inApps/v1/transactions/1000000000000000", { headers: { authorization: `Bearer ${jwt}` } });
    return result.ok || result.status === 404 ? { ok: true, label: `App Store Server API · ${bundleId}` } : { ok: false, error: httpError("App Store Server API", result) };
  },
  async "google-sa"(values, item, { fetchImpl, now }) {
    let account;
    try { account = JSON.parse(first(values, roleNames(item, "json"))); } catch { return { ok: false, error: "JSON du compte de service illisible." }; }
    if (!account?.client_email || !account?.private_key) return { ok: false, error: "client_email ou private_key absent du JSON." };
    let assertion;
    try { assertion = googleAssertion(account, item.scope || "https://www.googleapis.com/auth/androidpublisher", now()); } catch { return { ok: false, error: "Unreadable service account private key." }; }
    const result = await call(fetchImpl, GOOGLE_TOKEN_URI, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
    });
    return result.ok && result.body?.access_token ? { ok: true, label: `Google · ${account.client_email}` } : { ok: false, error: httpError("Google OAuth", result) };
  },
  async youtube(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { authorization: `Bearer ${token}` } });
    const channel = result.body?.items?.[0];
    return result.ok && channel ? { ok: true, label: `YouTube · ${channel.snippet?.title || channel.id}` } : { ok: false, error: result.ok ? "No YouTube channel on this account." : httpError("YouTube", result) };
  },
  async tiktok(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const result = await call(fetchImpl, "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name", { headers: { authorization: `Bearer ${token}` } });
    const user = result.body?.data?.user;
    return result.ok && user ? { ok: true, label: `TikTok · ${user.display_name || user.open_id}` } : { ok: false, error: httpError("TikTok", result) };
  },
  async instagram(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    // An Instagram Login token (what the OAuth hand-off stores) answers on graph.instagram.com, a Facebook Login one on graph.facebook.com.
    const direct = await call(fetchImpl, "https://graph.instagram.com/v21.0/me?fields=user_id,username", { headers: { authorization: `Bearer ${token}` } });
    if (direct.ok && (direct.body?.username || direct.body?.user_id)) return { ok: true, label: `Instagram · @${direct.body.username || direct.body.user_id}` };
    const result = await call(fetchImpl, "https://graph.facebook.com/v21.0/me?fields=id,name", { headers: { authorization: `Bearer ${token}` } });
    return result.ok && result.body?.id ? { ok: true, label: `Meta · ${result.body.name || result.body.id}` } : { ok: false, error: httpError("Instagram Graph", result) };
  },
  async shopify(values, item, { fetchImpl }) {
    const token = first(values, roleNames(item, "token"));
    const shop = first(values, roleNames(item, "shop")).replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop)) return { ok: false, error: "Domaine attendu : boutique.myshopify.com" };
    const result = await call(fetchImpl, `https://${shop}/admin/api/2025-01/shop.json`, { headers: { "x-shopify-access-token": token } });
    return result.ok ? { ok: true, label: `Shopify · ${result.body?.shop?.name || shop}` } : { ok: false, error: httpError("Shopify", result) };
  },
};

function roleNames(item, role) {
  const fields = (item.fields || []).filter((field) => (field.role || "token") === role);
  return fields.map((field) => field.name);
}

export async function verifyAccess(item, values, { fetchImpl = fetch, now = Date.now, account = "", publish = false } = {}) {
  const verifier = VERIFIERS[item.verify] || VERIFIERS.present;
  const presence = await VERIFIERS.present(values, item);
  if (!presence.ok) return presence;
  try { return await verifier(values, item, { fetchImpl, now, account, publish }); } catch (error) {
    // The fetch error of a value that cannot travel in a header is technical, and may quote the value.
    if (/ByteString|header value/i.test(error.message)) return { ok: false, refused: true, error: "The saved value is not a key: it holds characters no key has. Save the key again." };
    return { ok: false, error: error.name === "AbortError" ? "The service did not respond in time." : `Verification failed: ${error.message}` };
  }
}

// Cloudflare inventory (zones, Workers, D1 names) with a token already verified.
export async function cloudflareInventory(token, { fetchImpl = fetch } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  const api = (pathname) => call(fetchImpl, `https://api.cloudflare.com/client/v4${pathname}`, { headers });
  const zones = await api("/zones?per_page=50");
  const accounts = await api("/accounts?per_page=5");
  const account = accounts.body?.result?.[0]?.id;
  const [workers, d1] = account ? await Promise.all([api(`/accounts/${account}/workers/scripts`), api(`/accounts/${account}/d1/database?per_page=50`)]) : [null, null];
  return {
    zones: (zones.body?.result || []).map((zone) => zone.name),
    workers: (workers?.body?.result || []).map((script) => script.id),
    d1: (d1?.body?.result || []).map((db) => db.name),
  };
}
