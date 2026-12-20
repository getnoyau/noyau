// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Reads colours and fonts out of style sheets and theme files. Pure text work, no file access.

const BUNDLED_NAME = /^(?:bs|fa|swiper|toastify|tw|cc|mdc|mat|md-sys|ion|rdp|radix|plyr|vjs|fc|leaflet)-/i;
const ICON_FONT = /icon|awesome|glyph|symbol|emoji|^fa[ -]|katex|^unicode/i;
const SYSTEM_FONTS = new Set(["inherit", "initial", "unset", "revert", "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-monospace", "ui-sans-serif", "ui-serif", "ui-rounded", "-apple-system", "blinkmacsystemfont", "segoe ui", "arial", "helvetica", "helvetica neue", "verdana", "tahoma", "georgia", "times", "times new roman", "courier", "courier new", "menlo", "monaco", "consolas", "sfmono-regular", "sf mono", "sf pro text", "sf pro display", "liberation mono", "liberation sans", "lucida console", "trebuchet ms", "impact", "normal", "bold"]);

const clamp = (/** @type {number} */ value) => Math.min(255, Math.max(0, Math.round(value)));
const hex = (/** @type {number[]} */ rgb) => `#${rgb.map((part) => clamp(part).toString(16).padStart(2, "0")).join("")}`;
const unit = (/** @type {string} */ text, scale = 1) => (text.endsWith("%") ? Number(text.slice(0, -1)) / 100 * scale : Number(text));

/** @param {number} h @param {number} s @param {number} l */
function fromHsl(h, s, l) {
  const at = (/** @type {number} */ n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return hex([at(0) * 255, at(8) * 255, at(4) * 255]);
}

/** @param {number} lightness @param {number} chroma @param {number} hue */
function fromOklch(lightness, chroma, hue) {
  const a = chroma * Math.cos(hue * Math.PI / 180), b = chroma * Math.sin(hue * Math.PI / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (/** @type {number} */ value) => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  return hex([gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)]);
}

/**
 * An opaque CSS colour as #rrggbb, or null for anything else (gradients, variables, transparent colours).
 * @param {string} input
 */
export function cssColor(input) {
  const text = String(input).trim().toLowerCase().replace(/\s*!(?:important|default)\b.*$/, "");
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return `#${short.slice(1).map((part) => part + part).join("")}`;
  if (/^#[0-9a-f]{6}(?:ff)?$/.test(text)) return text.slice(0, 7);
  // "222 47% 11%": the parts of hsl(), as several component kits store them.
  const call = /^(rgb|hsl|oklch)a?\(([^()]+)\)$/.exec(text) || (/^[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%$/.test(text) ? [text, "hsl", text] : null);
  if (!call) return null;
  const parts = call[2].split(/[\s,/]+/).filter(Boolean).map((part) => part.replace(/deg$/, ""));
  if (parts.length < 3 || parts.some((part) => !/^-?[\d.]+%?$/.test(part)) || (parts[3] && unit(parts[3]) < 1)) return null;
  if (call[1] === "rgb") return hex(parts.slice(0, 3).map((part) => unit(part, 255)));
  if (call[1] === "hsl") return fromHsl(((Number.parseFloat(parts[0]) % 360) + 360) % 360, unit(parts[1]), unit(parts[2]));
  return fromOklch(unit(parts[0]), unit(parts[1], 0.4), Number.parseFloat(parts[2]));
}

const tally = (/** @type {Map<string, number>} */ map, /** @type {string} */ key, amount = 1) => map.set(key, (map.get(key) || 0) + amount);

/** What was seen so far: named colours and fonts, and how often each is used. */
export function brandNotes() {
  return {
    /** @type {Map<string, { value: string, file: string }[]>} */ named: new Map(),
    /** @type {Map<string, number>} */ variables: new Map(),
    /** @type {Map<string, number>} */ literals: new Map(),
    /** @type {Map<string, string>} */ stacks: new Map(),
    /** @type {Map<string, { family: string, weights: Set<number>, source: string, file: string }>} */ fonts: new Map(),
    /** @type {Map<string, number>} */ families: new Map(),
  };
}
/** @typedef {ReturnType<typeof brandNotes>} BrandNotes */

/** @param {BrandNotes} notes @param {string} name @param {string | null} value @param {string} file */
function addNamed(notes, name, value, file) {
  // One or two letters, or a hash: minified code or a drawing script, not a name somebody chose.
  if (!value || name.length < 3 || /^[a-z]-?[0-9a-f]{6}$/i.test(name) || BUNDLED_NAME.test(name)) return;
  const list = notes.named.get(name) || [];
  if (!list.some((item) => item.value === value)) list.push({ value, file });
  notes.named.set(name, list);
}

const plainFamily = (/** @type {string} */ text) => text.split(",")[0].trim().replace(/^["']|["']$/g, "").replace(/\s+/g, " ");

/** @param {BrandNotes} notes @param {string} name @param {string} source @param {string} file @param {number[]} [weights] */
function addFont(notes, name, source, file, weights = []) {
  // Build tools suffix the name of a variable font file.
  const family = name.replace(/ (?:Variable|VF)$/i, "").trim();
  if (!/^[\p{L}\d][\p{L}\d ._-]{1,50}$/u.test(family) || SYSTEM_FONTS.has(family.toLowerCase()) || ICON_FONT.test(family)) return;
  const font = notes.fonts.get(family.toLowerCase()) || { family, weights: new Set(), source, file };
  for (const weight of weights) if (weight >= 100 && weight <= 1000) font.weights.add(weight);
  notes.fonts.set(family.toLowerCase(), font);
}

/** CSS, SCSS, Less, and the <style> parts of a page. @param {BrandNotes} notes @param {string} source @param {string} file */
export function readStyles(notes, source, file) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, name, value] of text.matchAll(/(?:--|\$|@)([a-z][\w-]{0,60})\s*:\s*([^;{}\n]{3,160})/gi)) {
    const color = cssColor(value);
    if (color) addNamed(notes, name, color, file);
    else if (/^["']?[\p{L}][^()]*,/u.test(value.trim())) notes.stacks.set(name, plainFamily(value));
  }
  for (const [, name] of text.matchAll(/\$([a-z][\w-]{0,60})(?!\s*:)/gi)) tally(notes.variables, name);
  for (const [found] of text.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)) tally(notes.literals, /** @type {string} */ (cssColor(found)));
  for (const [block] of text.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
    const family = /font-family\s*:\s*([^;}]+)/i.exec(block);
    if (family) addFont(notes, plainFamily(family[1]), "file", file, (/font-weight\s*:\s*([\d ]+)/i.exec(block)?.[1] || "").split(/\s+/).map(Number));
  }
  for (const [, value] of text.replace(/@font-face\s*\{[^}]*\}/gi, "").matchAll(/font-family\s*:\s*([^;{}\n]{2,160})/gi)) {
    const variable = /^var\(--([\w-]+)/.exec(value.trim());
    tally(notes.families, variable ? `--${variable[1]}` : plainFamily(value).toLowerCase());
  }
}

/** Any text file: fonts loaded from a service, and uses of the named colours. @param {BrandNotes} notes @param {string} text @param {string} file */
export function readUses(notes, text, file) {
  for (const [, name] of text.matchAll(/var\(\s*--([a-z][\w-]{0,60})/gi)) tally(notes.variables, name);
  for (const [, query] of text.matchAll(/fonts\.(?:googleapis\.com|bunny\.net)\/css2?\?([^"'\s)<>]+)/gi)) {
    for (const family of query.replaceAll("&amp;", "&").split("&").filter((part) => part.startsWith("family=")).flatMap((part) => part.slice(7).split("|"))) {
      const [name, axes = ""] = decodeFamily(family).split(":");
      addFont(notes, name, "web", file, [...axes.matchAll(/(?<!\d)[1-9]00(?!\d)/g)].map(Number));
    }
  }
  for (const [, names] of text.matchAll(/import\s*\{([^}]{1,400})\}\s*from\s*["']next\/font\/google["']/g)) {
    for (const name of names.split(",")) addFont(notes, name.trim().split(/\s+as\s+/)[0].replaceAll("_", " "), "web", file);
  }
  for (const [, name] of text.matchAll(/\bGoogleFonts\.([a-z][A-Za-z0-9]+)\(/g)) addFont(notes, name.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/^./, (first) => first.toUpperCase()), "web", file);
}

const decodeFamily = (/** @type {string} */ text) => { try { return decodeURIComponent(text).replaceAll("+", " "); } catch { return text.replaceAll("+", " "); } };

/** A theme file in code: `primary: "#7C3AED"`, `Color(0xFF7C3AED)`, `<color name="accent">#7c3aed</color>`. @param {BrandNotes} notes @param {string} text @param {string} file */
export function readTheme(notes, text, file) {
  const pairs = [
    ...text.matchAll(/["']?([A-Za-z][\w-]{1,40})["']?\s*[:=]\s*(?:const\s+)?(?:Color\(\s*)?["']?(#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|0xff[0-9a-f]{6}\b)/gi),
    ...text.matchAll(/<color\s+name="([\w-]{2,40})"\s*>\s*(#[0-9a-f]{6,8})\s*</gi),
  ];
  for (const [, name, value] of pairs) {
    const color = cssColor(/^0x/i.test(value) ? `#${value.slice(4)}` : value.length === 9 && /^#ff/i.test(value) ? `#${value.slice(3)}` : value);
    if (!color) continue;
    addNamed(notes, name, color, file);
    tally(notes.variables, name, 2);
  }
}

const channels = (/** @type {string} */ value) => [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
const isNeutral = (/** @type {string} */ value) => { const parts = channels(value); return Math.max(...parts) - Math.min(...parts) < 24; };
const near = (/** @type {string} */ a, /** @type {string} */ b) => { const right = channels(b); return channels(a).every((part, index) => Math.abs(part - right[index]) <= 8); };

/** Named colours, most used first. Shades that look the same count once. @param {BrandNotes} notes @param {number} limit kept of each kind, coloured and neutral */
export function brandColors(notes, limit) {
  /** @type {Map<string, { value: string, name: string, best: number, uses: number, file: string }>} */
  const byValue = new Map();
  for (const [name, list] of notes.named) {
    // A name with one value per theme or page: each value gets its share of the uses.
    const uses = Math.ceil((notes.variables.get(name) || 0) / list.length);
    for (const { value, file } of list) {
      const color = byValue.get(value) || { value, name, best: uses, uses: notes.literals.get(value) || 0, file };
      color.uses += uses;
      if (uses > color.best) Object.assign(color, { name, best: uses, file });
      byValue.set(value, color);
    }
  }
  /** @type {{ value: string, name: string, uses: number, file: string, neutral: boolean }[]} */
  const kept = [];
  const count = { true: 0, false: 0 };
  // A colour named after its role comes before a shade used a little more often.
  const weight = (/** @type {{ name: string, uses: number }} */ { name, uses }) => (/(?:^|[-_])(?:primary|accent|brand)$/i.test(name) ? uses * 4 + 10 : uses);
  for (const { value, name, uses, file } of [...byValue.values()].sort((a, b) => weight(b) - weight(a) || a.value.localeCompare(b.value))) {
    const neutral = isNeutral(value);
    const twin = kept.find((item) => item.neutral === neutral && near(item.value, value));
    if (twin) { twin.uses += uses; continue; }
    const kind = /** @type {"true" | "false"} */ (String(neutral));
    if (count[kind] >= limit) continue;
    count[kind] += 1;
    kept.push({ value, name, uses, file, neutral });
  }
  return kept;
}

/** Fonts the project loads, most used first. @param {BrandNotes} notes @param {number} limit */
export function brandFonts(notes, limit) {
  const uses = new Map();
  for (const [name, total] of notes.families) {
    const family = name.startsWith("--") ? notes.stacks.get(name.slice(2))?.toLowerCase() : name;
    if (family) tally(uses, family.replace(/ (?:variable|vf)$/, ""), total);
  }
  return [...notes.fonts].map(([key, { family, weights, source, file }]) => ({ family, weights: [...weights].sort((a, b) => a - b), source, uses: uses.get(key) || 0, file }))
    // A local font file that no style uses is left over; a font loaded from a service may be applied from code.
    .filter((font) => font.uses || font.source === "web")
    .sort((a, b) => b.uses - a.uses || a.family.localeCompare(b.family)).slice(0, limit);
}
