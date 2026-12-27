// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Self-made avatars and banners: one SVG composition from the brand (logo, name, tagline, colors), no external image API.
// Pure and shared: the server rasterizes it with Chromium at the network's exact size, the demo shows the SVG as is.

// The design brief, for people and for the run agent that refines a banner (noyau-social.mjs banner --spec).
export const DESIGN_SPEC = `Brand banner and avatar, drawn by Noyau from the project itself.
- Inputs: the project logo (never redrawn or recolored), the brand name, a one-line tagline from the bio, two colors sampled from the logo (else the project accent).
- Canvas: the network's exact upload size. Everything that carries meaning (logo, name, tagline) sits inside the safe area every device shows, centered vertically, and never under the avatar that overlaps the banner (X, LinkedIn).
- Background: the brand's dark base, or a near-white paper; one quiet texture only: a soft gradient mesh, a fine grid fading out, or film grain. No stock clipart, no photos, no emoji, no fake UI, no slogans the founder did not write.
- Type: Inter, brand name bold with tight tracking, tagline regular at about 40% of the name size, at most one line each; shrink to fit, never wrap or crop.
- Contrast: text at least 4.5:1 on what is behind it; the accent is for light and texture, not for body text.
- Avatar: the logo alone, centered, inside the circle crop (inner 60%), on the base color or a soft glow; no text.
- Variants: 1 mesh (dark, centered), 2 grid (dark, left aligned, glow behind the logo), 3 paper (light, centered, logo on a dark tile). A new seed moves the light, not the layout.
- Refine with: node scripts/noyau-social.mjs banner <run> --variant <1-3> [--seed n] [--tagline "…"] [--accent #rrggbb] [--background #rrggbb], look at the PNG, then submit it for approval.`;

export const VARIANTS = ["mesh", "grid", "paper"];
export const FONT_STACK = "Inter, 'Helvetica Neue', Arial, 'Liberation Sans', sans-serif";
const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_ACCENT = "#b8ff5e";

export const escapeXml = (value) => String(value ?? "").replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]);
const round = (value) => Math.round(value * 10) / 10;

// Seeded random numbers: the same seed draws the same banner.
export function random(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function toRgb(hex) { const value = parseInt(hex.slice(1), 16); return [(value >> 16) & 255, (value >> 8) & 255, value & 255]; }
const toHex = (rgb) => `#${rgb.map((part) => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, "0")).join("")}`;
export function toHsl(hex) {
  const [r, g, b] = toRgb(hex).map((part) => part / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min; const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function fromHsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
  return toHex([0, 8, 4].map((n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
}
export function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Base, ink and the two lights of a variant, from the sampled or given colors.
/**
 * @param {{ accent?: string, accent2?: string, background?: string }} [colors]
 * @param {string} [variant]
 */
export function palette({ accent, accent2, background } = {}, variant = "mesh") {
  const main = HEX.test(accent || "") ? accent : DEFAULT_ACCENT;
  const [h, s] = toHsl(main);
  const second = HEX.test(accent2 || "") ? accent2 : fromHsl((h + 48) % 360, Math.max(0.45, s), 0.55);
  if (variant === "paper") {
    const base = fromHsl(h, Math.min(0.25, s), 0.965);
    const tile = HEX.test(background || "") && luminance(background) < 0.08 ? background : fromHsl(h, Math.min(0.3, s), 0.08);
    return { base, ink: fromHsl(h, 0.2, 0.09), muted: fromHsl(h, 0.12, 0.34), accent: main, accent2: second, tile, dark: false };
  }
  const base = HEX.test(background || "") && luminance(background) < 0.08 ? background : fromHsl(h, Math.min(0.3, s * 0.5), 0.055);
  return { base, ink: "#f4f7f2", muted: "#b9c2bc", accent: main, accent2: second, tile: null, dark: true };
}

// Inter's average advance, in em: wide enough that an estimated line never overflows the real one.
export const textWidth = (value, size, weight = 700) => String(value).length * size * (weight >= 600 ? 0.6 : 0.52);

// The one-line tagline: the bio's first sentence, cut at a word to fit.
export function taglineFrom(bio, max = 64) {
  const first = String(bio || "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0].replace(/[.!]$/, "");
  if (first.length <= max) return first;
  const cut = first.slice(0, max - 1); const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:-]+$/, "")}…`;
}

// The area that carries meaning: the safe area, minus the avatar that overlaps the banner's lower left.
export function contentBox(banner) {
  const safe = banner.safe || banner;
  const box = { x: (banner.width - safe.width) / 2, y: (banner.height - safe.height) / 2, width: safe.width, height: safe.height };
  const overlap = banner.overlap;
  if (overlap) {
    const right = overlap.x + overlap.width + banner.width * 0.02;
    if (right > box.x) { box.width -= right - box.x; box.x = right; }
  }
  return box;
}

function background(spec, colors, variant, rand, ids) {
  const { width, height } = spec;
  const parts = [`<rect width="${width}" height="${height}" fill="${colors.base}"/>`];
  const defs = [];
  const blob = (id, color, cx, cy, r, opacity) => {
    defs.push(`<radialGradient id="${ids}${id}" cx="${round(cx)}" cy="${round(cy)}" r="${round(r)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`);
    parts.push(`<rect width="${width}" height="${height}" fill="url(#${ids}${id})"/>`);
  };
  const span = Math.max(width, height);
  if (variant === "mesh") {
    blob("a", colors.accent, width * (0.05 + rand() * 0.25), height * (0.1 + rand() * 0.5), span * (0.45 + rand() * 0.15), 0.42);
    blob("b", colors.accent2, width * (0.7 + rand() * 0.25), height * (0.5 + rand() * 0.5), span * (0.4 + rand() * 0.15), 0.34);
    blob("c", colors.accent, width * (0.45 + rand() * 0.2), height * (1.05 + rand() * 0.2), span * 0.3, 0.18);
  } else if (variant === "grid") {
    const cell = Math.max(16, Math.round(Math.min(width, height) / (9 + Math.round(rand() * 4))));
    defs.push(`<pattern id="${ids}g" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse"><path d="M${cell} 0H0V${cell}" fill="none" stroke="${colors.ink}" stroke-opacity="0.12" stroke-width="${Math.max(1, Math.round(cell / 60))}"/></pattern>`);
    defs.push(`<radialGradient id="${ids}f" cx="0.5" cy="0.5" r="0.62"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><mask id="${ids}m"><rect width="${width}" height="${height}" fill="url(#${ids}f)"/></mask>`);
    parts.push(`<rect width="${width}" height="${height}" fill="url(#${ids}g)" mask="url(#${ids}m)"/>`);
    blob("b", colors.accent2, width * (0.8 + rand() * 0.2), height * (rand() * 0.3), span * 0.35, 0.22);
  } else {
    blob("a", colors.accent, width * (0.85 + rand() * 0.15), height * (rand() * 0.3), span * 0.45, 0.28);
    blob("b", colors.accent2, width * (rand() * 0.2), height * (0.8 + rand() * 0.2), span * 0.4, 0.22);
  }
  defs.push(`<filter id="${ids}n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${Math.floor(rand() * 999)}" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="${colors.dark ? 0.07 : 0.05}"/></feComponentTransfer></filter>`);
  parts.push(`<rect width="${width}" height="${height}" filter="url(#${ids}n)"/>`);
  return { defs: defs.join(""), body: parts.join("") };
}

// A picture made for this account, cropped to the canvas and veiled with the base color so the name stays readable.
function picture(spec, colors, href, opacity) {
  const size = `width="${spec.width}" height="${spec.height}"`;
  return { defs: "", body: `<rect ${size} fill="${colors.base}"/><image href="${escapeXml(href)}" ${size} preserveAspectRatio="xMidYMid slice"/><rect ${size} fill="${colors.base}" fill-opacity="${opacity}"/>` };
}

// round: a framed logo cut to a disc (its own square never shows inside a round avatar).
function logoMark({ logo, x, y, size, colors, ids, glow, round: disc = false }) {
  if (!logo) return "";
  const parts = [];
  if (disc) {
    const cx = round(x + size / 2); const cy = round(y + size / 2); const r = round(size * 0.44);
    if (glow) parts.push(`<circle cx="${cx}" cy="${cy}" r="${round(size * 0.85)}" fill="url(#${ids}glow)"/>`);
    parts.push(`<clipPath id="${ids}disc"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>`);
    parts.push(`<image href="${escapeXml(logo)}" x="${round(x)}" y="${round(y)}" width="${round(size)}" height="${round(size)}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${ids}disc)"/>`);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colors.accent}" stroke-opacity="0.35" stroke-width="${round(size * 0.012)}"/>`);
    return parts.join("");
  }
  if (glow) parts.push(`<circle cx="${round(x + size / 2)}" cy="${round(y + size / 2)}" r="${round(size * 0.95)}" fill="url(#${ids}glow)"/>`);
  if (colors.tile) {
    const pad = size * 0.18;
    parts.push(`<rect x="${round(x - pad)}" y="${round(y - pad)}" width="${round(size + pad * 2)}" height="${round(size + pad * 2)}" rx="${round(size * 0.26)}" fill="${colors.tile}"/>`);
  }
  parts.push(`<image href="${escapeXml(logo)}" x="${round(x)}" y="${round(y)}" width="${round(size)}" height="${round(size)}" preserveAspectRatio="xMidYMid meet"/>`);
  return parts.join("");
}

// The banner SVG. spec = { width, height, safe, overlap }, logo = data URL, variant = 0..2, seed = any integer.
// framed: the logo brings its own opaque background, so it gets no tile.
export function composeBanner({ spec, brand = "", tagline = "", logo = "", framed = false, colors: given = {}, variant = 0, seed = 1, backdrop = "" }) {
  const name = VARIANTS[variant] || VARIANTS[0];
  const colors = { ...palette(given, name), ...(framed ? { tile: null } : {}) };
  const rand = random(seed * 31 + variant);
  const ids = `b${variant}`;
  const { width, height } = spec;
  const box = contentBox(spec);
  const back = backdrop ? picture(spec, colors, backdrop, [0.55, 0.7, 0.8][variant] ?? 0.6) : background(spec, colors, name, rand, ids);
  // Sizes from the safe height, then shrunk until the row fits the box.
  let mark = Math.min(box.height * 0.5, box.width * 0.2);
  let title = box.height * 0.28;
  const line = taglineFrom(tagline);
  const rowWidth = () => (logo ? mark * (colors.tile ? 1.36 : 1) + title * 0.6 : 0) + Math.max(textWidth(brand, title), line ? textWidth(line, title * 0.4, 400) : 0);
  while (rowWidth() > box.width * 0.88 && title > 8) { title *= 0.94; mark = Math.min(mark, title * 1.8); }
  const sub = title * 0.4;
  const row = rowWidth();
  const left = name === "grid" ? box.x + box.width * 0.06 : box.x + (box.width - row) / 2;
  const middle = box.y + box.height / 2;
  const textX = left + (logo ? mark * (colors.tile ? 1.36 : 1) + title * 0.6 : 0);
  const markX = left + (colors.tile && logo ? mark * 0.18 : 0);
  const titleY = line ? middle - sub * 0.15 : middle + title * 0.36;
  const glow = name === "grid" ? `<radialGradient id="${ids}glow"><stop offset="0" stop-color="${colors.accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${colors.accent}" stop-opacity="0"/></radialGradient>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${back.defs}${glow}</defs>${back.body}`
    + logoMark({ logo, x: markX, y: middle - mark / 2, size: mark, colors, ids, glow: Boolean(glow) })
    + `<text x="${round(textX)}" y="${round(titleY)}" font-family="${FONT_STACK}" font-weight="700" font-size="${round(title)}" letter-spacing="${round(-title * 0.02)}" fill="${colors.ink}">${escapeXml(brand)}</text>`
    + (line ? `<text x="${round(textX)}" y="${round(middle + sub * 1.55)}" font-family="${FONT_STACK}" font-weight="400" font-size="${round(sub)}" fill="${colors.muted}">${escapeXml(line)}</text>` : "")
    + "</svg>";
}

// The avatar SVG: the logo alone inside the circle crop.
export function composeAvatar({ spec, logo = "", framed = false, colors: given = {}, variant = 0, seed = 1, backdrop = "" }) {
  const name = VARIANTS[variant] || VARIANTS[0];
  const colors = { ...palette(given, name), ...(framed ? { tile: null } : {}) };
  const rand = random(seed * 17 + variant);
  const ids = `a${variant}`;
  const { width, height } = spec;
  const back = backdrop ? picture(spec, colors, backdrop, [0.15, 0.3, 0.45][variant] ?? 0.3) : background(spec, colors, name, rand, ids);
  const size = Math.min(width, height) * (framed ? 0.74 : colors.tile ? 0.42 : 0.58);
  const glow = name === "grid" ? `<radialGradient id="${ids}glow"><stop offset="0" stop-color="${colors.accent}" stop-opacity="0.4"/><stop offset="1" stop-color="${colors.accent}" stop-opacity="0"/></radialGradient>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${back.defs}${glow}</defs>${back.body}`
    + logoMark({ logo, x: (width - size) / 2, y: (height - size) / 2, size, colors, ids, glow: Boolean(glow), round: framed }) + "</svg>";
}
