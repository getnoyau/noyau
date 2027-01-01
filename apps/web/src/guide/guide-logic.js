// SPDX-License-Identifier: AGPL-3.0-only
// Pure help mode logic (guided tour, checklist): tested by guide-logic.test.js, no DOM or i18n.

export const GUIDE_KEY = "noyau:guide";
export const TOUR_EVENT = "noyau:tour";
export const HELP_EVENT = "noyau:help";
export const PREPARE_EVENT = "noyau:guide-prepare";
export const GUIDE_CHANGED_EVENT = "noyau:guide-changed";

// Full tour order: home screen, then a thread, then back home.
export const WELCOME_TOUR = ["new-agent", "conversation", "terminal", "files", "quotas", "projects", "search", "settings", "help"];

// Each step: where to go first (prepare) and the data-tour anchors to try, in order.
export const STEP_TARGETS = {
  "new-agent": { prepare: "home", targets: ["new-agent"] },
  conversation: { prepare: "thread", targets: ["composer", "view-toggle", "thread-more"] },
  terminal: { prepare: "thread", targets: ["view-toggle", "thread-more"] },
  files: { prepare: "thread", targets: ["files", "thread-more"] },
  quotas: { prepare: "home", targets: ["quotas"] },
  projects: { prepare: "home", targets: ["projects", "more"] },
  search: { prepare: "home", targets: ["search"] },
  settings: { prepare: "home", targets: ["settings", "more"] },
  help: { prepare: "home", targets: ["help", "more"] },
};

// "Show me": one mini tour per help center article.
export const MINI_TOURS = {
  agents: ["new-agent"],
  conversation: ["conversation"],
  terminal: ["terminal"],
  files: ["files"],
  quotas: ["quotas"],
  projects: ["projects"],
  search: ["search"],
  settings: ["settings"],
};

export function tourSteps(id) {
  if (id === "welcome") return [...WELCOME_TOUR];
  return MINI_TOURS[id] ? [...MINI_TOURS[id]] : [];
}

export const tourSelector = (name) => `[data-tour="${name}"]`;

// First visible element among the step anchors (the same anchor exists on desktop and phone).
export function resolveTarget(stepId, root, visible = defaultVisible) {
  const step = STEP_TARGETS[stepId];
  if (!step || !root) return null;
  for (const name of step.targets) {
    for (const element of root.querySelectorAll(tourSelector(name))) if (visible(element)) return { element, anchor: name };
  }
  return null;
}

function defaultVisible(element) {
  const box = element.getBoundingClientRect();
  if (box.bottom < 0 || box.top > innerHeight) return false;
  return reachableTarget(element);
}

// Shown but maybe scrolled out of view (phone home below the fold): the tour scrolls to it.
export function reachableTarget(element) {
  const box = element.getBoundingClientRect();
  if (box.width < 2 || box.height < 2) return false;
  if (box.right < 0 || box.left > innerWidth) return false;
  const style = getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
}

// Places the bubble next to the target: below, else above, else right, else left; always on screen.
export function placeBubble(target, bubble, viewport, gap = 12, margin = 12) {
  const clampX = (x) => Math.max(margin, Math.min(x, viewport.width - bubble.width - margin));
  const clampY = (y) => Math.max(margin, Math.min(y, viewport.height - bubble.height - margin));
  const centerX = target.left + target.width / 2 - bubble.width / 2;
  const centerY = target.top + target.height / 2 - bubble.height / 2;
  const room = {
    bottom: viewport.height - (target.top + target.height) - gap - margin,
    top: target.top - gap - margin,
    right: viewport.width - (target.left + target.width) - gap - margin,
    left: target.left - gap - margin,
  };
  if (room.bottom >= bubble.height) return { side: "bottom", top: target.top + target.height + gap, left: clampX(centerX) };
  if (room.top >= bubble.height) return { side: "top", top: target.top - gap - bubble.height, left: clampX(centerX) };
  if (room.right >= bubble.width) return { side: "right", top: clampY(centerY), left: target.left + target.width + gap };
  if (room.left >= bubble.width) return { side: "left", top: clampY(centerY), left: target.left - gap - bubble.width };
  return { side: "center", top: clampY((viewport.height - bubble.height) / 2), left: clampX((viewport.width - bubble.width) / 2) };
}

export function readGuide(storage) {
  try { return JSON.parse(storage?.getItem(GUIDE_KEY) || "null") || {}; } catch { return {}; }
}

export function writeGuide(storage, patch) {
  const next = { ...readGuide(storage), ...patch };
  try { storage?.setItem(GUIDE_KEY, JSON.stringify(next)); } catch { /* storage full or denied */ }
  return next;
}

// Tour offered only once, after onboarding; never under an automated browser, unless ?tour= is explicit.
// The phone app's demo runs its own tour (demo/demo-tour.js): a second one would cover it.
export function autoTour({ search = "", setupCompleted, guide = {}, webdriver = false, hasOwnTour = false }) {
  const forced = new URLSearchParams(search).get("tour");
  if (forced) return forced;
  if (hasOwnTour || webdriver || setupCompleted === false) return null;
  return guide.tourSeen ? null : "welcome";
}

// "Getting started" checklist: each item is checked from Noyau's real state.
export const CHECKLIST = ["engine", "project", "agent", "tour", "phone"];

export function checklist({ status = null, projects = [], sessions = [], guide = {} }) {
  const engines = (status?.agents || []).filter((agent) => agent.installed && agent.signedIn);
  const done = {
    engine: engines.length > 0,
    project: projects.length > 0,
    agent: sessions.some((session) => session.assistant !== "shell"),
    tour: Boolean(guide.tourDone),
    phone: Boolean(status?.phoneSeenAt || guide.phoneSeen),
  };
  const items = CHECKLIST.map((id) => ({ id, done: done[id] }));
  return { items, count: items.filter((item) => item.done).length, total: items.length, engines: engines.map((agent) => agent.label), next: items.find((item) => !item.done)?.id || null };
}

// Article search: every word must appear, accents and case ignored.
const fold = (value) => String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function filterTopics(topics, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return topics;
  return topics.filter((topic) => { const text = fold(`${topic.title} ${topic.text} ${(topic.keywords || []).join(" ")}`); return words.every((word) => text.includes(word)); });
}
