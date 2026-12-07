// SPDX-License-Identifier: AGPL-3.0-only
// Restricted access before release: ALLOWED_IPS (Pages secret, comma-separated IPs). Without the variable, the site is open.
// Home, pricing, legal and support pages stay public so payment providers and app stores can review them before launch.
const PAGES = "|fr|es|de|it|pt|nl|pl|ja|ko|zh|pricing|fr/tarifs|es/precios|de/preise|it/prezzi|pt/precos|nl/prijzen|pl/cennik|ja/pricing|ko/pricing|zh/pricing|legal|terms|privacy|support|fr/legal|fr/terms|fr/privacy|fr/support";
const PUBLIC = new RegExp(`^/(?:(?:${PAGES})(?:/(?:index\\.html)?)?|index\\.html|assets/[^/]+)$`);

export async function onRequest({ request, env, next }) {
  // One canonical host, so search engines never index www separately.
  const url = new URL(request.url);
  if (url.hostname === "www.getnoyau.com") { url.hostname = "getnoyau.com"; return Response.redirect(url.toString(), 301); }
  const allowed = String(env.ALLOWED_IPS || "").split(",").map((ip) => ip.trim()).filter(Boolean);
  if (!allowed.length || allowed.includes(request.headers.get("CF-Connecting-IP") || "") || PUBLIC.test(new URL(request.url).pathname)) return next();
  return new Response("Noyau arrive bientôt. / Noyau is coming soon.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
