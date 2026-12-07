// SPDX-License-Identifier: AGPL-3.0-only
// Every popup of the demo with how to open it, shared by ergo-dialogues.spec.mjs and the capture script.
// menu: a menu or popover (focus may stay on its button). only: "desktop" | "phone". noOpener: opened by a shortcut or event, no control to hand focus back to.
// :visible applies to each alternative of a selector list, not only the last one.
import { openProjectFiles } from "./helpers/open-project-files.mjs";
const vis = (page, sel) => page.locator(sel.split(",").map((s) => `${s.trim()}:visible`).join(", ")).first();
const click = (sel) => (page) => vis(page, sel).click();
const thread = "&session=demo-atlas-checkout";
// Composer chips sit behind « More tools » when the bar is narrow.
// The phone composer shows its engine and permission chips once the field is focused.
// Card actions only take clicks once the card is hovered, as with a mouse.
const cardAction = (sel) => async (page) => { const card = page.locator(".agent-card:visible").filter({ has: page.locator(sel) }).first(); await card.hover(); await card.locator(sel).click(); };
const chip = (sel) => async (page) => { if (!(await page.locator(`${sel}:visible`).count())) await vis(page, ".agent-chat-compose textarea").click(); await vis(page, sel).click(); };

// Windows that mount late (lazy or event-driven): wait for the phone slide-in to end before measuring.
const settle = (sel) => async (page) => { await page.locator(sel).waitFor(); await page.waitForFunction((sel) => document.querySelector(sel).getAnimations({ subtree: true }).every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity), sel); };
const tmenu = (name) => async (page) => { await vis(page, '.ny-tmenu-trigger, [data-tour="thread-more"]').click(); await page.locator(".ny-tmenu").getByRole("button", { name }).first().click(); };

export const CASES = [
  // Dialogs
  // Phone: through the New sheet; wait for the modal's slide-in to end before measuring.
  { name: "new-agent", url: "", open: click('[data-tour="new-agent"]'), then: async (page) => { const item = page.locator('[role="menuitem"][data-new="agent"]:visible, .ny-new-sheet [data-new="agent"]:visible').first(); if (await item.waitFor({ timeout: 3000 }).then(() => true, () => false)) await item.click(); await page.locator(".new-agent-modal").waitFor({ timeout: 10_000 }); await page.waitForFunction(() => document.querySelector(".new-agent-modal").closest(".ny-modal-layer, body").getAnimations({ subtree: true }).every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity)); }, selector: ".new-agent-modal" },
  { name: "new-menu", url: "", only: "desktop", menu: true, open: click(".ny-new-button") },
  // Opened from the New menu so focus has a control to come back to; wait for the phone slide-in to end before measuring.
  { name: "team", url: "", open: click('[data-tour="new-agent"]'), then: async (page) => { const item = page.locator('[role="menuitem"][data-new="team"]:visible').first(); if (await item.isVisible().catch(() => false)) await item.click(); else await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:team-launch", { detail: {} }))); await page.locator(".team-launch").waitFor(); await page.waitForFunction(() => document.querySelector(".team-launch").getAnimations({ subtree: true }).every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity)); }, selector: ".team-launch" },
  { name: "palette", url: "", keyboardOnly: true, noOpener: true, open: (page) => page.keyboard.press("Control+k"), selector: ".palette-backdrop > *" },
  { name: "close-agent", url: "", only: "desktop", open: cardAction(".agent-card-archive"), selector: ".close-agent-modal" },
  { name: "edit-agent", url: "", only: "desktop", open: cardAction(".agent-card-edit") },
  { name: "agent-description", url: "", only: "desktop", menu: true, open: async (page) => { const card = vis(page, ".agent-card"); await card.hover(); await card.locator(".agent-desc-btn").click(); } },
  { name: "quota-stats", url: "", open: click(".quota-info, .mobile-home-quota-info") },
  { name: "usage-costs", url: "", open: (page) => page.locator(".quota-info:visible, .mobile-home-quota-info:visible").nth(1).click() },
  // Top bar popovers
  { name: "sync", url: "", menu: true, open: click(".nys-button"), selector: ".nys-panel" },
  { name: "notifications", url: "", menu: true, open: click(".nyc-bell"), selector: ".nyc-panel" },
  { name: "inbox", url: "", menu: true, open: click(".inbox-button") },
  // Sidebar menus
  { name: "thread-more", url: "", only: "desktop", menu: true, open: async (page) => { await vis(page, ".ny-thread").hover(); await vis(page, ".ny-thread-more").click(); } },
  { name: "thread-context", url: "", only: "desktop", menu: true, open: (page) => vis(page, ".ny-thread").click({ button: "right" }) },
  { name: "profile", url: "", only: "desktop", menu: true, open: click(".profile-chip"), selector: ".profile-menu" },
  { name: "help", url: "", menu: true, only: "desktop", open: click(".ny-help-button") },
  // Thread view
  { name: "agent-actions", url: thread, menu: true, open: click('.ny-tmenu-trigger, [data-tour="thread-more"]') },
  { name: "project-inbox", url: thread, menu: true, only: "desktop", open: click(".project-inbox-toggle") },
  { name: "context", url: thread, menu: true, only: "desktop", open: click(".context-control-toggle"), selector: ".context-control-menu" },
  { name: "engine", url: thread, menu: true, open: chip(".engine-chip"), selector: ".ny-dropup" },
  { name: "permissions", url: thread, menu: true, open: chip(".permission-chip"), selector: ".permission-menu" },
  { name: "more-tools", url: thread, menu: true, only: "phone", open: click(".agent-chat-more-tools"), selector: ".agent-chat-tools-panel" },
  // Projects
  { name: "new-project", url: "&view=projects", only: "desktop", open: async (page) => { await vis(page, ".ny-newmenu-trigger").click(); await vis(page, '[data-new="project"]').click(); }, then: settle(".project-modal"), selector: ".project-modal" },
  { name: "header-new", url: "", menu: true, only: "desktop", open: click(".ny-newmenu-trigger"), selector: ".ny-newmenu-pop" },
  { name: "phone-new", url: "", only: "phone", open: click(".ny-home-new"), then: settle(".ny-new-sheet"), selector: ".ny-new-sheet" },
  { name: "new-task", url: "", open: async (page) => { await vis(page, ".ny-newmenu-trigger, .ny-home-new").click(); await vis(page, '[data-new="task"]').click(); }, selector: ".ny-newtask-modal" },
  // Phone keeps Partager in the header "•••" menu; Supprimer lives there on every width.
  { name: "project-share", url: "&view=projects", open: async (page, phone) => { await vis(page, ".pw-card-open").click(); if (!phone) return vis(page, ".pw-share").click(); await vis(page, ".pw-head-more").click(); await page.locator(".ny-tmenu").getByRole("button", { name: /^(Partager|Share)$/ }).click(); }, then: settle(".nysh-dialog"), selector: ".nysh-dialog" },
  { name: "project-edit", url: "&view=projects", only: "desktop", open: async (page) => { await vis(page, ".pw-card-open").click(); await page.getByRole("button", { name: /^(Éditer|Edit)$/ }).first().click(); } },
  { name: "project-delete", url: "&view=projects", only: "desktop", open: async (page) => { await vis(page, ".pw-card-open").click(); await vis(page, ".pw-head-more").click(); await page.locator(".ny-tmenu").getByRole("button", { name: /^(Supprimer le projet|Delete project)$/ }).click(); } },
  // Tasks and notes
  { name: "todo-options", url: "&view=todos", menu: true, open: click(".todo-command-more > summary"), selector: ".todo-command-panel" },
  { name: "todo-folder", url: "&view=todos", open: async (page) => { const btn = page.locator(".todo-command-btn:visible", { hasText: /Dossier|Folder/ }); if (!(await btn.count())) await vis(page, ".todo-command-more > summary").click(); await btn.first().click(); }, selector: ".todo-folder-modal" },
  { name: "todo-delete", url: "&view=todos", only: "desktop", open: click(".todo-folder-delete") },
  { name: "notes-import", url: "&view=notes", only: "desktop", open: (page) => page.getByRole("button", { name: /^(Importer et exporter|Import and export)$/ }).first().click() },
  // Confirmation (shared dialog host)
  { name: "confirm-clear", url: thread, only: "desktop", open: (page) => page.getByRole("button", { name: /^(Vider la conversation|Clear conversation)$/ }).first().click(), selector: ".ny-dialog" },
  // Audited once loaded: the header reads « Chargement… » beside the list skeleton for a moment.
  { name: "files", url: thread, open: (page) => openProjectFiles(page), then: (page) => page.waitForFunction(() => document.querySelector(".agent-project-files-modal .project-file-item:not(.project-file-skeleton)") && !document.querySelector(".agent-project-files-modal .project-file-skeleton")) },
  // Windows opened from the agent's « ⋯ » menu (a sheet on the phone).
  { name: "agent-memory", url: thread, open: tmenu(/^(Mémoire de l’agent|Agent memory)/), selector: ".ny-mem-modal" },
  { name: "agent-share", url: thread, open: tmenu(/^(Partager l'agent|Share agent)/), then: settle(".nysh-dialog"), selector: ".nysh-dialog" },
  { name: "remote-access", url: thread, open: tmenu(/^(Travailler dessus|Work on it)/), selector: ".nyra" },
  // Side drawer on the shared base: full height on the right, full screen on the phone.
  // Opened from the thread header's pull request chip, shown on every width.
  { name: "git", url: thread, open: (page) => page.getByRole("button", { name: /^(Ouvrir la PR #\d+ dans le panneau Git|Open PR #\d+ in the Git panel)$/ }).filter({ visible: true }).first().click(), then: settle(".git-panel"), selector: ".git-panel" },
  // ≤900 px the request summary is a drawer; wider it stays docked beside the thread (not a window).
  { name: "timeline", url: thread, only: "phone", open: tmenu(/^(Panneau latéral|Side panel)/), then: settle(".agent-chat-timeline-drawer"), selector: ".agent-chat-timeline-drawer" },
  { name: "workflows", url: "", open: (page) => page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-workflows"))), then: settle(".workflows-modal"), noOpener: true, selector: ".workflows-modal" },
  { name: "file-preview", url: "&view=projects", open: async (page) => { await page.locator(".content").getByText("Atlas").first().click(); await page.locator(".pw-tabs button").filter({ hasText: /^(Fichiers|Files)/ }).first().click(); await vis(page, ".project-file-item:not(.project-folder-item) .project-file-name").click(); }, selector: ".project-file-preview-modal" },
];
