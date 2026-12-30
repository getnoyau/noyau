// SPDX-License-Identifier: AGPL-3.0-only
// Page ergonomics audit: alignments, heights, overflows, unstyled buttons, raw loading states.
// Usage in a test: const issues = await auditUi(page, { scope: ".admin-page" }); expect(issues).toEqual([]);
// anatomy: true adds the page-structure checks (bare section header, card in a card, choice group without selection,
// several primary buttons in one zone, button text on several lines, page title repeated in the content).

const INTERACTIVE = "button, a[role=button], [role=tab], input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select";

function auditInPage({ scope, ignore, touchMin, anatomy, INTERACTIVE }) {
  const root = scope ? document.querySelector(scope) : document.body;
  if (!root) return [`portée introuvable : ${scope}`];
  const vw = window.innerWidth;
  const issues = [];
  const ignored = (el) => ignore.some((sel) => el.closest(sel));
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) return false;
    // Content of a closed <details>: not displayed, but Chromium leaves it a box.
    if (el.closest("details:not([open]) > :not(summary)")) return false;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  // Actually visible part: rectangle clipped by the ancestors that hide their overflow.
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
    for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const st = getComputedStyle(node);
      if (st.overflowX === "visible" && st.overflowY === "visible") continue;
      const c = node.getBoundingClientRect();
      left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  const name = (el) => {
    const label = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "").trim().replace(/\s+/g, " ").slice(0, 40);
    const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    return `${el.tagName.toLowerCase()}${cls}${label ? ` « ${label} »` : ""}`;
  };
  // Fixed or sticky layer (dock, bar, sheet): what scrolls underneath is not an overlap.
  const layer = (el) => { for (let node = el; node && node !== document.documentElement; node = node.parentElement) if (/fixed|sticky/.test(getComputedStyle(node).position)) return node; return null; };
  // Hit area: the box, or a larger positioned ::before that enlarges it.
  // Borderless field inside a search frame barely taller: the finger targets the frame.
  const hitHeight = (el, box) => { if (el.tagName === "INPUT" && parseFloat(getComputedStyle(el).borderTopWidth) === 0 && el.parentElement) { const ph = el.parentElement.getBoundingClientRect().height; if (ph <= box.height + 4) box = { height: ph }; } const before = getComputedStyle(el, "::before"); if (before.content === "none" || before.position !== "absolute") return box.height; const h = parseFloat(before.height) || box.height - (parseFloat(before.top) || 0) - (parseFloat(before.bottom) || 0); return Math.max(box.height, h); };
  // oklab()/color() from color-mix(): the browser converts it to sRGB on a 1×1 canvas.
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (value) => {
    const m = value.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [r, g, b, a]; }
    if (!value || value === "transparent" || !paint) return null;
    paint.clearRect(0, 0, 1, 1); paint.fillStyle = value; paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const luminance = ([r, g, b]) => { const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  // Background actually behind an element: first opaque ancestor, blended with the translucent backgrounds above. null if image or gradient.
  const backdrop = (el) => {
    const stack = [];
    for (let node = el; node; node = node.parentElement) {
      const st = getComputedStyle(node);
      if (st.backgroundImage !== "none") return null;
      const c = rgba(st.backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 0.99) break; }
    }
    let out = stack.length && stack[stack.length - 1][3] >= 0.99 ? stack.pop() : [255, 255, 255, 1];
    for (const c of stack.reverse()) out = out.map((v, i) => (i < 3 ? c[i] * c[3] + v * (1 - c[3]) : 1));
    return out;
  };
  const add = (kind, el, detail) => { const line = `${kind} : ${name(el)}${detail ? ` (${detail})` : ""}`; if (!issues.includes(line)) issues.push(line); };

  const controls = [...root.querySelectorAll(INTERACTIVE)].filter((el) => visible(el) && !ignored(el) && shown(el).width > 1 && shown(el).height > 1);
  const bodyFont = getComputedStyle(document.body).fontFamily;
  for (const el of controls) {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    // Button or field left with the browser style.
    if (/^rgb\((239|240), (239|240), (239|240)\)$|^rgb\(233, 233, 237\)$/.test(style.backgroundColor) || /outset|inset/.test(style.borderTopStyle) || (el.tagName !== "SELECT" && style.fontFamily !== bodyFont && !/mono/i.test(style.fontFamily) && /Times|Arial|system-ui$/.test(style.fontFamily))) add("sans style", el, `${style.backgroundColor}, ${style.borderTopStyle}, ${style.fontFamily.slice(0, 30)}`);
    if (shown(el).right > vw + 1 || shown(el).left < -1) add("hors écran", el, `${Math.round(box.left)}→${Math.round(box.right)} / ${vw}`);
    if (vw < 760 && hitHeight(el, box) + 0.5 < touchMin && !el.closest("[data-audit-dense]")) add("cible tactile trop petite", el, `${Math.round(box.height)} px < ${touchMin}`);
  }

  // Controls in the same row: same height and same vertical center.
  const rows = new Map();
  for (const el of controls) {
    const parent = el.parentElement;
    if (!parent) continue;
    const display = getComputedStyle(parent).display;
    if (!/flex|grid/.test(display)) continue;
    if (!rows.has(parent)) rows.set(parent, []);
    rows.get(parent).push(el);
  }
  for (const [parent, items] of rows) {
    if (items.length < 2 || ignored(parent)) continue;
    const boxes = items.map((el) => ({ el, box: el.getBoundingClientRect() }));
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i], b = boxes[j];
      const sameLine = a.box.top < b.box.bottom && b.box.top < a.box.bottom;
      if (!sameLine) continue;
      if (a.el.tagName === "TEXTAREA" || b.el.tagName === "TEXTAREA" || a.el.matches("[role=switch]") || b.el.matches("[role=switch]")) continue;
      const dh = Math.abs(a.box.height - b.box.height);
      const dc = Math.abs((a.box.top + a.box.bottom) / 2 - (b.box.top + b.box.bottom) / 2);
      if (dh > 4) add("hauteurs inégales dans une rangée", b.el, `${Math.round(b.box.height)} px contre ${Math.round(a.box.height)} px pour ${name(a.el)}`);
      else if (dc > 3) add("mal centré verticalement", b.el, `décalé de ${Math.round(dc)} px par rapport à ${name(a.el)}`);
    }
  }

  // Sibling cards of the same grid: same height on the same line.
  for (const parent of root.querySelectorAll("*")) {
    if (ignored(parent) || !/grid|flex/.test(getComputedStyle(parent).display)) continue;
    const kids = [...parent.children].filter(visible);
    if (kids.length < 2) continue;
    const byClass = new Map();
    for (const kid of kids) { const key = `${kid.tagName}.${kid.classList[0] || ""}`; if (!byClass.has(key)) byClass.set(key, []); byClass.get(key).push(kid); }
    for (const group of byClass.values()) {
      if (group.length < 2) continue;
      const boxes = group.map((el) => el.getBoundingClientRect());
      if (boxes.some((box) => box.height < 48)) continue; // only targets cards
      // Card grid whose last row keeps a single card next to empty cells.
      const cols = getComputedStyle(parent).display.includes("grid") ? getComputedStyle(parent).gridTemplateColumns.split(" ").filter(Boolean).length : 0;
      const last = boxes[boxes.length - 1], gridBox = parent.getBoundingClientRect();
      if (cols >= 2 && group.length === kids.length && group.length > cols && group.length % cols === 1 && boxes.filter((box) => Math.abs(box.top - last.top) < 2).length === 1 && boxes.every((box) => box.height < 240) && last.width < gridBox.width * 0.75) add("carte seule sur la dernière ligne de la grille", group[group.length - 1], `${group.length} cartes sur ${cols} colonnes`);
      if (group[0].matches(INTERACTIVE)) continue; // clickable tiles: only the orphan card counts
      for (let i = 1; i < boxes.length; i += 1) {
        if (Math.abs(boxes[i].top - boxes[0].top) > 2) continue;
        if (Math.abs(boxes[i].height - boxes[0].height) > 4) { add("cartes de hauteurs inégales", group[i], `${Math.round(boxes[i].height)} px contre ${Math.round(boxes[0].height)} px`); break; }
      }
    }
  }

  // Text cut off or overflowing without an ellipsis; loading state as raw text.
  for (const el of root.querySelectorAll("*")) {
    if (ignored(el) || !visible(el)) continue;
    const own = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!own) continue;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    if (shown(el).right > vw + 1) add("texte hors écran", el, `${Math.round(box.right)} / ${vw}`);
    // SVG text has no CSS box: its scrollWidth and clientWidth are not comparable, only "off screen" applies.
    if (!(el instanceof SVGElement) && el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "auto" && style.overflowX !== "scroll" && style.textOverflow !== "ellipsis" && el.clientWidth > 0) add("texte qui déborde", el, `${el.scrollWidth} px dans ${el.clientWidth} px`);
    // Text contrast on its real background (WCAG: 3 minimum for secondary or large text).
    const bg = !el.closest(":disabled, [aria-disabled=true], .disabled") && backdrop(el);
    const fg = rgba(style.color);
    if (bg && fg && fg[3] > 0.5) {
      const shownColor = fg.map((v, i) => (i < 3 ? v * fg[3] + bg[i] * (1 - fg[3]) : 1));
      const [l1, l2] = [luminance(shownColor), luminance(bg)].sort((a, b) => b - a);
      const ratio = (l1 + 0.05) / (l2 + 0.05);
      if (ratio < 3) add("texte peu lisible sur son fond", el, `contraste ${ratio.toFixed(1)} : 1`);
    }
    // Title or text stuck to the top of the screen (no margin under the status bar).
    // Text scrolled out of a scroll container is not on screen.
    const seen = shown(el);
    if (seen.height > 1 && box.top >= 0 && box.top < 6 && window.scrollY === 0 && !layer(el)) add("texte collé en haut de l'écran", el, `${Math.round(box.top)} px`);
    if (/^(chargement|loading)\s*(…|\.\.\.)?$/i.test(el.textContent.trim()) && !el.closest("[aria-busy=true] .ny-skeleton")) add("chargement en texte brut, mettre un squelette", el);
  }

  // Content stuck to the edge of a frame (visible border, padding too small).
  for (const el of root.querySelectorAll("*")) {
    if (ignored(el) || !visible(el) || el.matches("input, textarea, select, hr, img, svg, canvas, iframe")) continue;
    const st = getComputedStyle(el);
    const bordered = ["Top", "Left"].every((side) => parseFloat(st[`border${side}Width`]) > 0 && st[`border${side}Style`] !== "none" && !/rgba\(.*, 0\)$/.test(st[`border${side}Color`]));
    if (!bordered) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 60 || box.height < 16) continue;
    const rects = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(), n = 0; node && n < 40; node = walker.nextNode(), n += 1) {
      if (!node.textContent.trim() || !visible(node.parentElement)) continue;
      // Text scrolled sideways out of a scroll container (timeline, board) starts where the container does.
      const clip = shown(node.parentElement);
      if (clip.height <= 1 || clip.width <= 1) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      rects.push(...[...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => ({ top: r.top, left: Math.max(r.left, clip.left) })));
    }
    if (!rects.length) continue;
    const top = Math.min(...rects.map((r) => r.top)) - box.top - parseFloat(st.borderTopWidth);
    const left = Math.min(...rects.map((r) => r.left)) - box.left - parseFloat(st.borderLeftWidth);
    const minTop = box.height <= 32 ? 2 : 4;
    if (top < minTop || left < 4) add("contenu collé au bord du cadre", el, `marge ${Math.round(top)} px en haut, ${Math.round(left)} px à gauche`);
  }

  // Interactive elements that overlap.
  for (let i = 0; i < controls.length; i += 1) for (let j = i + 1; j < controls.length; j += 1) {
    const a = controls[i], b = controls[j];
    if (a.contains(b) || b.contains(a) || layer(a) !== layer(b)) continue;
    const x = shown(a), y = shown(b);
    const w = Math.min(x.right, y.right) - Math.max(x.left, y.left), h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
    // Small button fully inside a larger one (handle on a card, eye in a field): intentional.
    const inside = (p, q) => p.left >= q.left - 1 && p.right <= q.right + 1 && p.top >= q.top - 1 && p.bottom <= q.bottom + 1;
    if (w > 2 && h > 2 && !inside(x, y) && !inside(y, x)) add("se chevauche avec un autre contrôle", b, name(a));
  }

  // anatomy (v2): page-level norms (rapport-ui-methode §4); opt-in so feature specs keep their [] while lots 3-5 land.
  if (!anatomy) return issues;
  const all = (selector) => [...root.querySelectorAll(selector)].filter((el) => visible(el) && !ignored(el));
  // Section titled by an h2 in its header: one sentence of description stays visible under it.
  for (const head of all("section > header")) {
    if (!head.querySelector(":scope > h2")) continue;
    if (![...head.querySelectorAll(":scope > p")].some(visible)) add("section sans description visible", head.querySelector("h2"));
  }
  // Card: bordered and rounded block of a real size. A card inside another card is one level too many.
  const isCard = (el) => {
    const st = getComputedStyle(el);
    if (!/block|flex|grid/.test(st.display) || parseFloat(st.borderTopLeftRadius) < 6) return false;
    const sides = ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(st[`border${side}Width`]) > 0 && st[`border${side}Style`] !== "none" && !/rgba\(.*, 0\)$/.test(st[`border${side}Color`]));
    const box = el.getBoundingClientRect();
    return sides && box.width >= 240 && box.height >= 64;
  };
  const LAYERS = "[role=dialog], [role=alertdialog], [role=menu], [role=listbox], .ny-modal, dialog";
  for (const el of all("div, section, article, aside, details, form")) {
    if (el.matches(INTERACTIVE) || el.matches(LAYERS) || !isCard(el)) continue;
    for (let node = el.parentElement; node && node !== root.parentElement; node = node.parentElement) {
      if (node.matches(LAYERS)) break;
      if (isCard(node)) { add("carte dans une carte", el, `dans ${name(node).split(" « ")[0]}`); break; }
    }
  }
  // Segments and tabs: one choice always shown as selected.
  for (const group of all("[role=radiogroup], [role=tablist], [role=group]")) {
    const items = [...group.querySelectorAll("[role=radio], [role=tab], button[aria-pressed]")].filter(visible);
    if (items.length < 2) continue;
    if (!items.some((el) => el.matches("[aria-checked=true], [aria-selected=true], [aria-pressed=true]"))) add("groupe de choix sans sélection", group, `${items.length} choix`);
  }
  // One primary action per zone (section, window, form).
  const accent = rgba(getComputedStyle(document.documentElement).getPropertyValue("--ny-accent").trim());
  // A switch that is on or a selected tab or toggle shows a state in the accent colour: it is not an action.
  const isState = (el) => el.matches("[role=switch], [role=tab], [role=radio], [aria-pressed], [aria-checked]");
  const isPrimary = (el) => !isState(el) && (el.matches(".primary, .ny-btn--primary") || (accent && String(rgba(getComputedStyle(el).backgroundColor)) === String(accent)));
  const zones = new Map();
  for (const el of controls) {
    if (el.tagName !== "BUTTON" || !isPrimary(el) || el.closest(".ny-topbar")) continue;
    const zone = el.closest("section, [role=dialog], form") || root;
    if (!zones.has(zone)) zones.set(zone, []);
    zones.get(zone).push(el);
  }
  for (const [zone, buttons] of zones) if (buttons.length > 1) add("plusieurs boutons principaux dans la même zone", buttons[1], `${buttons.length} dans ${name(zone).split(" « ")[0]}`);
  // Button label wrapped over several lines. Card-like buttons lay out blocks on purpose: only inline labels count.
  const inlineOnly = (el) => [...el.querySelectorAll("*")].every((child) => child.closest("svg") || /^(inline|contents)/.test(getComputedStyle(child).display));
  for (const el of controls) {
    if (el.tagName !== "BUTTON" || el.matches("[role=switch], [role=tab]") || !inlineOnly(el)) continue;
    const lines = new Set();
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      if (!node.data.trim()) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) lines.add(Math.round(r.top / 4));
    }
    if (lines.size > 1 && el.getBoundingClientRect().height > 44) add("bouton sur plusieurs lignes", el, `${lines.size} lignes`);
  }
  // Checkbox or radio beside its text: centred on the first line, or on the whole text when it has several.
  for (const box of all("label input[type=checkbox], label input[type=radio]")) {
    const frame = box.getBoundingClientRect();
    const lines = [];
    const texts = document.createTreeWalker(box.closest("label"), NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      if (!node.data.trim() || !visible(node.parentElement)) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) lines.push(r);
    }
    if (!lines.length) continue;
    const first = lines.reduce((top, r) => (r.top < top.top ? r : top));
    const isBeside = first.top < frame.bottom && first.bottom > frame.top;
    if (!isBeside) continue;
    const middle = (frame.top + frame.bottom) / 2;
    const block = (first.top + Math.max(...lines.map((r) => r.bottom))) / 2;
    const gap = Math.min(Math.abs(middle - (first.top + first.bottom) / 2), Math.abs(middle - block));
    if (gap > 1.5) add("case décalée de son texte", box.closest("label"), `${Math.round(gap * 10) / 10} px`);
  }
  // Page title shown twice: in the top bar and again as a heading of the page.
  const barTitle = document.querySelector(".ny-topbar-title h1, .ny-topbar-title strong, .ny-topbar-title h2");
  const title = barTitle && visible(barTitle) ? barTitle.textContent.trim() : "";
  if (title) for (const heading of all(".content h1, .content h2")) {
    if (!heading.closest(".ny-topbar") && heading.textContent.trim() === title) { add("en-tête de page en double", heading, `déjà dans la barre du haut`); break; }
  }
  return issues;
}

export async function auditUi(page, { scope = null, ignore = [], touchMin = 36, anatomy = false } = {}) {
  return page.evaluate(auditInPage, { scope, ignore, touchMin, anatomy, INTERACTIVE });
}

// Slows /api responses to audit loading states (skeletons) before the data arrives.
export async function slowApi(page, ms = 1500) {
  await page.route("**/api/**", async (route) => { await new Promise((resolve) => setTimeout(resolve, ms)); await route.continue(); });
}
