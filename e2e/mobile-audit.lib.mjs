// SPDX-License-Identifier: AGPL-3.0-only
// Allow late list updates or scrolling to settle between passes.
const SCROLL_SETTLE_MS = 300;

// Phone layout checks, run in the page: returns a list of readable defects.
export function auditLayout({ safe, phase = "top" }) {
  const W = innerWidth, H = innerHeight, out = [];
  const label = (el) => (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28) || el.className?.toString().split(" ")[0] || el.tagName;
  const id = (el) => `${el.tagName.toLowerCase()}${el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : ""} « ${label(el)} »`;
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && +s.opacity > 0.05; };
  const onTop = (el, r) => { const x = Math.min(Math.max(r.left + r.width / 2, 1), W - 1), y = Math.min(Math.max(r.top + r.height / 2, 1), H - 1); const hit = document.elementFromPoint(x, y); return hit && (el.contains(hit) || hit.contains(el)); };
  const inHScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if ((ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") && p.getBoundingClientRect().right <= W + 1) return true; } return false; };
  if (document.scrollingElement.scrollWidth > W + 1) out.push(`débordement page : ${document.scrollingElement.scrollWidth} px pour ${W}`);
  const controls = [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=button]")].filter(visible)
    // A full-screen clickable backdrop (closing a sheet) is not a misplaced button.
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width * r.height < W * H * 0.6; });
  if (phase === "bottom") return dockCheck();
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= H) continue;
    if ((r.right > W + 1 || r.left < -1) && !inHScroller(el) && onTop(el, r)) out.push(`hors écran : ${id(el)} (${Math.round(r.left)}→${Math.round(r.right)})`);
    if (r.top < safe - 1 && r.bottom > 0 && onTop(el, { left: r.left, width: r.width, top: r.top, height: Math.min(r.height, safe - 1 - r.top) })) out.push(`sous l'heure : ${id(el)} (haut ${Math.round(r.top)})`);
  }
  // Labels cut off without an ellipsis (text clipped hard).
  for (const el of document.querySelectorAll("button, a, label, h1, h2, h3, h4, span, b, strong, small, p, div")) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(); if (r.bottom <= 0 || r.top >= H || r.right > W + 1) continue;
    const s = getComputedStyle(el);
    const clipX = el.scrollWidth > el.clientWidth + 1 && s.overflowX !== "visible" && s.textOverflow !== "ellipsis" && s.overflowX !== "auto" && s.overflowX !== "scroll";
    const clipY = el.scrollHeight > el.clientHeight + 2 && (s.overflowY === "hidden" || s.overflowY === "clip") && !s.webkitLineClamp?.match(/\d/) && el.clientHeight > 0;
    if (clipX || clipY) out.push(`libellé coupé : ${id(el)} (${el.scrollWidth}×${el.scrollHeight} dans ${el.clientWidth}×${el.clientHeight})`);
  }
  // Double outline: a bordered control inside a bordered parent of almost the same size.
  const ring = (el) => { const s = getComputedStyle(el); return (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none" && !/rgba\(.*, 0\)|transparent/.test(s.borderTopColor)) || /inset 0px 0px 0px [1-9]/.test(s.boxShadow) || /0px 0px 0px [1-9]px/.test(s.boxShadow) || (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 && document.activeElement !== el); };
  for (const el of controls) {
    if (!ring(el)) continue;
    const r = el.getBoundingClientRect();
    for (let p = el.parentElement, depth = 0; p && depth < 3; p = p.parentElement, depth++) {
      const q = p.getBoundingClientRect();
      if (q.width - r.width > 12 || q.height - r.height > 12) break;
      if (ring(p)) { out.push(`double contour : ${id(el)} dans ${id(p)}`); break; }
    }
  }
  return [...new Set(out)];
  // Bottom bar: a control hidden under the dock even once the page is scrolled to the bottom.
  function dockCheck() {
    // A sticky or fixed bar must stay below the clock once the page is scrolled.
    const pinned = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const st = getComputedStyle(p); if (st.position === "sticky") return true; if (/auto|scroll/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 4) return false; if (st.position === "fixed") return true; } return false; };
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.top < safe - 1 && r.bottom > 0 && pinned(el) && onTop(el, { left: r.left, width: r.width, top: Math.max(r.top, 0), height: Math.min(r.height, safe - 1 - Math.max(r.top, 0)) })) out.push(`barre collante sous l'heure : ${id(el)} (haut ${Math.round(r.top)})`);
    }
  const dock = document.querySelector(".workspace-dock");
  const dockTop = dock && visible(dock) ? dock.getBoundingClientRect().top : H;
  for (const el of controls) {
    if (dock?.contains(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.top < dockTop - 2 && r.bottom > dockTop + 4 && r.top < H) {
      const hit = document.elementFromPoint(Math.min(r.left + r.width / 2, W - 1), Math.min(r.bottom - 2, H - 1));
      if (hit && dock?.contains(hit)) out.push(`sous la barre du bas : ${id(el)}`);
    }
  }
  return [...new Set(out)];
  }
}

export async function scrollAllToBottom(page) {
  // Lists still loading or a smooth scroll can leave the page short of its end: repeat until it holds still.
  for (let pass = 0; pass < 4; pass += 1) {
    const moved = await page.evaluate(() => { let moved = false; for (const el of [document.scrollingElement, ...document.querySelectorAll("*")]) { if (el.scrollHeight > el.clientHeight + 4) { const o = getComputedStyle(el).overflowY; if ((el === document.scrollingElement || o === "auto" || o === "scroll") && el.scrollTop < el.scrollHeight - el.clientHeight - 1) { el.scrollTo({ top: el.scrollHeight, behavior: "instant" }); moved = true; } } } return moved; });
    await page.waitForTimeout(SCROLL_SETTLE_MS);
    if (!moved && pass > 0) break;
  }
}
