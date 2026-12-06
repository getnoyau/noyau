// SPDX-License-Identifier: AGPL-3.0-only
// Store headlines; *text* is highlighted.
export const COPY = {
  "1-accueil": {
    fr: ["Tous vos agents IA, *d'un coup d'œil*", "Quotas, statuts et réponses en attente, réunis sur un seul écran."],
    en: ["All your AI agents, *at a glance*", "Quotas, status and pending replies on a single screen."],
    es: ["Todos tus agentes de IA, *de un vistazo*", "Cuotas, estados y respuestas pendientes en una sola pantalla."],
    de: ["Alle deine KI-Agenten *auf einen Blick*", "Kontingente, Status und offene Antworten auf einem Bildschirm."],
  },
  "2-fil": {
    fr: ["Répondez à vos agents *où que vous soyez*", "Suivez chaque fil en direct et relancez le travail depuis votre téléphone."],
    en: ["Reply to your agents *from anywhere*", "Follow every thread live and keep work moving from your phone."],
    es: ["Responde a tus agentes *desde cualquier lugar*", "Sigue cada conversación en directo y avanza el trabajo desde tu móvil."],
    de: ["Antworte deinen Agenten *von überall*", "Verfolge jeden Verlauf live und bring die Arbeit vom Handy aus voran."],
  },
  "3-projets": {
    fr: ["Vos projets, *sur votre propre machine*", "Le code reste chez vous. Noyau se connecte à votre ordinateur."],
    en: ["Your projects, *on your own machine*", "Your code stays with you. Noyau connects to your computer."],
    es: ["Tus proyectos, *en tu propio equipo*", "Tu código se queda contigo. Noyau se conecta a tu ordenador."],
    de: ["Deine Projekte, *auf deinem eigenen Rechner*", "Dein Code bleibt bei dir. Noyau verbindet sich mit deinem Computer."],
  },
  "4-taches": {
    fr: ["Tâches et tickets, *en Kanban*", "Confiez une tâche à un agent et suivez-la jusqu'au bout."],
    en: ["Tasks and tickets, *on a Kanban board*", "Hand a task to an agent and follow it through to done."],
    es: ["Tareas y tickets, *en Kanban*", "Asigna una tarea a un agente y síguela hasta el final."],
    de: ["Aufgaben und Tickets *im Kanban*", "Gib einem Agenten eine Aufgabe und verfolge sie bis zum Ende."],
  },
  "5-connexion": {
    fr: ["Connecté *en quelques secondes*", "Sur votre Wi-Fi, Noyau trouve votre ordinateur tout seul."],
    en: ["Connected *in seconds*", "On your Wi-Fi, Noyau finds your computer by itself."],
    es: ["Conectado *en segundos*", "En tu wifi, Noyau encuentra tu ordenador solo."],
    de: ["Verbunden *in Sekunden*", "Im WLAN findet Noyau deinen Computer von selbst."],
  },
};
// App Preview only: the last scene unlocks the real lock screen with Face ID.
export const UNLOCK = {
  fr: "Ouvert *d'un regard* avec Face ID",
  en: "Unlocked *in a glance* with Face ID",
  es: "Abierto *con una mirada* con Face ID",
  de: "Entsperrt *mit einem Blick* per Face ID",
};
// Intro and outro lines of the App Preview (also the phone pane of the homepage "And much more" clip).
export const TAGLINES = {
  fr: ["Vos agents IA, dans votre poche.", "Toute votre équipe d'agents IA, au même endroit."],
  en: ["Your AI agents, in your pocket.", "Your whole team of AI agents, in one place."],
  es: ["Tus agentes de IA, en tu bolsillo.", "Todo tu equipo de agentes de IA, en un solo lugar."],
  de: ["Deine KI-Agenten in der Hosentasche.", "Dein ganzes Team aus KI-Agenten an einem Ort."],
};
export const LOGO = `<svg viewBox="0 0 512 512"><circle cx="256" cy="256" r="64" fill="#b8ff5e"/><g fill="none" stroke="#b8ff5e" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1 -128 -222"/></g></svg>`;
const FONT_DIR = new URL("../../apps/web/public/fonts/", import.meta.url).href;
export const FONTS = `@font-face{font-family:Inter;src:url(${FONT_DIR}inter-latin-wght-normal.woff2) format("woff2");font-weight:100 900}
@font-face{font-family:Inter;src:url(${FONT_DIR}inter-latin-ext-wght-normal.woff2) format("woff2");font-weight:100 900;unicode-range:U+0100-024F,U+1E00-1EFF}`;
export const hl = (s) => s.replace(/\*(.+?)\*/g, '<em>$1</em>');
