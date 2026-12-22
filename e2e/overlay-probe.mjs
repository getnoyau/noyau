// SPDX-License-Identifier: AGPL-3.0-only
// Generic checks for a popup (dialog, sheet, menu, popover): find it, then test geometry, focus, Escape and outside click.
import { auditUi } from "./ui-audit.mjs";

// Starts watching the DOM so the overlay a click adds can be found afterwards.
export async function watchOverlays(page) {
  await page.evaluate(() => {
    window.__added = [];
    // Floating parts of the page already on screen (the sidebar): late data landing inside one does not make it a popup.
    window.__floatingBefore = new Set([...document.querySelectorAll("body *")].filter((el) => /fixed|absolute/.test(getComputedStyle(el).position) && el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1));
    window.__overlayObserver?.disconnect();
    window.__overlayObserver = new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) window.__added.push(n); });
    window.__overlayObserver.observe(document.body, { childList: true, subtree: true });
  });
}

// Marks the panel of the overlay opened since watchOverlays with data-probe="overlay"; returns its description or null.
export async function findOverlay(page, selector = null) {
  return page.evaluate((selector) => {
    document.querySelectorAll("[data-probe]").forEach((el) => el.removeAttribute("data-probe"));
    const vw = innerWidth, vh = innerHeight;
    const visible = (el) => { const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || !el.checkVisibility()) return false; for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden") return false; } return true; };
    let panel = null;
    if (selector) panel = [...document.querySelectorAll(selector)].filter(visible).pop() || null;
    else {
      const floating = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) if (/fixed|absolute/.test(getComputedStyle(n).position)) return n; return null; };
      const roots = new Set();
      for (const n of window.__added || []) { if (!n.isConnected || !visible(n)) continue; const f = floating(n); if (window.__floatingBefore?.has(f)) continue; if (f) roots.add(f); else if (n.matches("[role=dialog],[role=alertdialog],[role=menu],[role=listbox]")) roots.add(n); }
      const outer = [...roots].filter((r) => ![...roots].some((o) => o !== r && o.contains(r)));
      const pick = (root) => {
        const r = root.getBoundingClientRect();
        if (r.width >= vw * 0.98 && r.height >= vh * 0.98) {
          const inner = root.querySelector("[role=dialog],[role=alertdialog],[role=menu],.ny-modal,.modal,.ny-sheet,section,div");
          const kids = [...root.querySelectorAll("[role=dialog],[role=alertdialog],[role=menu],.ny-modal,.modal,.ny-sheet")].filter(visible);
          return kids[0] || inner || root;
        }
        return root;
      };
      const panels = outer.map(pick).filter(visible);
      panels.sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height);
      panel = panels[0] || null;
    }
    if (!panel) return null;
    panel.setAttribute("data-probe", "overlay");
    const r = panel.getBoundingClientRect();
    return { cls: String(panel.className).slice(0, 60), role: panel.getAttribute("role"), rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }, vw, vh };
  }, selector);
}

// Geometry and focus problems of the marked overlay.
export async function overlayIssues(page, { phone = false, menu = false, keyboardOnly = false } = {}) {
  return page.evaluate(({ phone, menu, keyboardOnly }) => {
    const el = document.querySelector("[data-probe=overlay]");
    if (!el) return ["overlay not found"];
    const out = [];
    const vw = innerWidth, vh = innerHeight;
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) out.push(`off screen ${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)} in ${vw}×${vh}`);
    // Anything covering the panel's bottom edge (phone dock, composer) means it opens underneath.
    for (const x of [r.left + 8, (r.left + r.right) / 2, r.right - 8]) {
      const y = Math.min(r.bottom, vh) - 3;
      const hit = document.elementFromPoint(Math.max(0, Math.min(vw - 1, x)), y);
      if (hit && !el.contains(hit) && !hit.contains(el)) { out.push(`covered at the bottom by ${hit.tagName.toLowerCase()}.${String(hit.className).split(" ")[0]}`); break; }
    }
    // Content taller than the panel must scroll inside it.
    const inScroller = (n) => { for (let p = n.parentElement; p; p = p.parentElement) { if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return true; if (p === el) return false; } return false; };
    const cut = [...el.querySelectorAll("*")].find((n) => { const b = n.getBoundingClientRect(); return b.height > 0 && b.bottom > Math.min(vh, r.bottom) + 2 && !n.closest("details:not([open]) > :not(summary)") && getComputedStyle(n).position !== "fixed" && !inScroller(n); });
    if (cut) out.push(`content cut off without internal scroll (${cut.tagName.toLowerCase()}.${String(cut.className).split(" ")[0]})`);
    const active = document.activeElement;
    if (!menu && !(active && (el.contains(active) || active === el))) out.push(`focus stays outside (${active?.tagName.toLowerCase()}.${String(active?.className || "").split(" ")[0]})`);
    const closer = [...el.querySelectorAll("button, [role=button]")].some((b) => b.getBoundingClientRect().width > 0 && /^(fermer|close|annuler|cancel|retour|back|terminé|done)(?![a-z])/i.test((b.getAttribute("aria-label") || b.textContent || "").trim()));
    // A desktop command palette closes with Esc like any launcher; on the phone it shows Annuler.
    if (!menu && !closer && !(keyboardOnly && !phone)) out.push("no visible close button");
    if (phone && !menu) {
      // Phone: the primary action is full width and last; secondary ones may share a row above it.
      const actions = el.querySelector(".ny-modal-actions, .modal-actions, .ny-dialog-actions");
      if (actions) {
        const buttons = [...actions.querySelectorAll(":scope > button, :scope > a.button")].filter((b) => b.getBoundingClientRect().width > 0);
        const a = actions.getBoundingClientRect();
        const primary = buttons.find((b) => b.matches(".ny-btn--primary, .ny-btn--danger, .primary, .ny-dialog-confirm, .danger"));
        if (primary) {
          const p = primary.getBoundingClientRect();
          if (p.width < a.width * 0.9 || buttons.some((b) => b !== primary && b.getBoundingClientRect().top > p.top + 1)) out.push("phone primary action not full width at the bottom");
        } else if (buttons.some((b) => b.getBoundingClientRect().width < a.width * 0.45)) out.push("phone actions not full width");
      }
    } else if (!menu) {
      const actions = el.querySelector(".ny-modal-actions, .modal-actions, .ny-dialog-actions");
      const primary = actions?.querySelector(":scope > :is(.ny-btn--primary, .ny-btn--danger, .primary, .ny-dialog-confirm, .danger)");
      if (primary) {
        const others = [...actions.querySelectorAll(":scope > button")].filter((b) => b !== primary && b.getBoundingClientRect().width > 0);
        if (others.some((b) => b.getBoundingClientRect().left > primary.getBoundingClientRect().left)) out.push("primary action not on the right");
      }
    }
    return out;
  }, { phone, menu, keyboardOnly });
}

export async function isOverlayOpen(page) {
  return page.evaluate(() => { const el = document.querySelector("[data-probe=overlay]"); if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && el.checkVisibility({ visibilityProperty: true }); });
}

// Clicks a point of the page outside the overlay, as far as possible from it.
export async function clickOutside(page) {
  const point = await page.evaluate(() => {
    const el = document.querySelector("[data-probe=overlay]");
    const r = el.getBoundingClientRect(); const vw = innerWidth, vh = innerHeight;
    const spots = [[vw - 4, vh / 2], [4, vh / 2], [vw / 2, 4], [vw / 2, vh - 4], [4, 4], [vw - 4, vh - 4]];
    return spots.find(([x, y]) => x < r.left - 2 || x > r.right + 2 || y < r.top - 2 || y > r.bottom + 2) || null;
  });
  if (!point) return false;
  await page.mouse.click(point[0], point[1]);
  return true;
}

export async function auditOverlay(page, { phone = false, ignore = [] } = {}) {
  return auditUi(page, { scope: "[data-probe=overlay]", touchMin: phone ? 40 : 36, ignore });
}
