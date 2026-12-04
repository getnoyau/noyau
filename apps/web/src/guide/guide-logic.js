// SPDX-License-Identifier: AGPL-3.0-only
// Logique pure du mode aide (visite guidée, checklist) : testée par guide-logic.test.js, sans DOM ni i18n.

export const GUIDE_KEY = "noyau:guide";
export const TOUR_EVENT = "noyau:tour";
export const HELP_EVENT = "noyau:help";
export const PREPARE_EVENT = "noyau:guide-prepare";
export const GUIDE_CHANGED_EVENT = "noyau:guide-changed";

// Ordre de la visite complète : écran d'accueil, puis un fil, puis retour à l'accueil.
export const WELCOME_TOUR = ["new-agent", "conversation", "terminal", "files", "quotas", "projects", "search", "settings", "help"];

// Chaque étape : où aller d'abord (prepare) et les ancres data-tour à essayer, dans l'ordre.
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

// « Montre-moi » : une mini-visite par fiche du centre d'aide.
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

// Premier élément visible parmi les ancres de l'étape (la même ancre existe au bureau et au téléphone).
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

// Place la bulle à côté de la cible : dessous, sinon dessus, sinon à droite, sinon à gauche ; toujours dans l'écran.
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
  try { storage?.setItem(GUIDE_KEY, JSON.stringify(next)); } catch { /* stockage plein ou refusé */ }
  return next;
}

// Visite proposée une seule fois, après la mise en route ; jamais sous un navigateur piloté, sauf ?tour= explicite.
export function autoTour({ search = "", setupCompleted, guide = {}, webdriver = false }) {
  const forced = new URLSearchParams(search).get("tour");
  if (forced) return forced;
  if (webdriver || setupCompleted === false) return null;
  return guide.tourSeen ? null : "welcome";
}

// Checklist « Prise en main » : chaque élément se coche d'après l'état réel de Noyau.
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

// Recherche des fiches : chaque mot doit apparaître, accents et casse ignorés.
const fold = (value) => String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function filterTopics(topics, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return topics;
  return topics.filter((topic) => { const text = fold(`${topic.title} ${topic.text} ${(topic.keywords || []).join(" ")}`); return words.every((word) => text.includes(word)); });
}
