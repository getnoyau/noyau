// SPDX-License-Identifier: AGPL-3.0-only
// Visite guidée de la démo publique (~60 s) : sept étapes qui naviguent dans l'app et éclairent l'élément montré.
// Lancée par « Montre-moi » ou ?tour=1. Navigation par l'événement noyau:navigate (main.jsx), sans rechargement.
import qrcode from "qrcode-generator";
import { STORY_SESSION } from "./story-demo.js";
import { setDemoScene } from "./map-demo.js";
import { LANGUAGE } from "../i18n.js";

const STEP_MS = 8000;
const INSTALL = "curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh";
const REPO_URL = "https://github.com/getnoyau/noyau";

const COPY = {
  fr: {
    steps: [
      ["Toutes tes IA connectées au même endroit", "Ajoute Claude Code, Codex, Gemini, Antigravity ou Ollama : le tableau de bord réunit tes agents, tes projets et leurs quotas en direct."],
      ["Notes Obsidian & tâches synchronisées façon Trello", "Importe ton coffre Obsidian, tague des notes en discussion et garde un tableau Kanban mis à jour automatiquement par tes agents."],
      ["Quota atteint ? Bascule auto, même mémoire", "Un compte Claude ou Codex est à sec : Noyau bascule sur un autre compte ou moteur sans perdre le fil ni la mémoire partagée."],
      ["Les agents se parlent", "Sur la carte vivante, chaque message part d'un agent vers un autre : une question, sa réponse, puis une relecture déléguée."],
      ["Toute ta machine en une carte", "Agents, services, crons, API externes : tout est relié. Un service tombe : un agent lit les erreurs du journal et le répare."],
      ["Bacs à sable multi-utilisateurs & plugins", "Invite ta famille ou ton équipe : isolation Linux bwrap par membre, et modules Calendrier, Courses, Budget à la carte."],
      ["Et dans ta poche (+ Ctrl+K IA)", "Scanne ce code pour tester sur mobile. Chez toi, Noyau s'installe en une commande et se pilote au doigt, à la voix ou via Ctrl+K."],
    ],
    pocket: "Tu y es déjà : chez toi, Noyau s'installe en une commande et se pilote depuis ce téléphone ou via Ctrl+K.",
    label: "Visite guidée", prev: "Précédent", next: "Suivant", pause: "Pause", play: "Reprendre", close: "Fermer la visite", restart: "Revoir", install: "Installer Noyau", copy: "Copier", copied: "Copié", of: "sur",
  },
  en: {
    steps: [
      ["All your AI engines in one cockpit", "Connect Claude Code, Codex, Gemini, Antigravity or Ollama: the dashboard shows your agents, projects and live quota windows at a glance."],
      ["Obsidian notes & Trello-style synced todos", "Import your Obsidian vault, tag notes right in chat, and keep a Kanban board automatically updated by your agents."],
      ["Quota hit? Auto-switch with shared memory", "When a Claude or Codex account runs dry, Noyau switches to another account or engine without losing the thread or shared memory."],
      ["Agents talk to each other", "On the live map, every message travels from one agent to another: a question, its answer, then a delegated review."],
      ["Your whole machine on one map", "Agents, services, crons, external APIs: all connected. If a service goes down, an agent reads the logs and brings it back to green."],
      ["Multi-user sandboxes & à la carte plugins", "Invite your family or team with Linux bwrap isolation per member, plus optional Calendar, Groceries and Budget modules."],
      ["And in your pocket (+ Ctrl+K AI)", "Scan this code for the mobile demo. At home, Noyau installs in one command and is driven from your phone, voice or Ctrl+K."],
    ],
    pocket: "You're already there: at home, Noyau installs with one command and is driven from this phone or Ctrl+K.",
    label: "Guided tour", prev: "Back", next: "Next", pause: "Pause", play: "Resume", close: "Close the tour", restart: "Replay", install: "Install Noyau", copy: "Copy", copied: "Copied", of: "of",
  },
  es: {
    steps: [
      ["Todas tus IA conectadas en un solo lugar", "Añade Claude Code, Codex, Gemini, Antigravity u Ollama: el panel reúne tus agentes, proyectos y cuotas en directo."],
      ["Notas Obsidian y tareas sincronizadas tipo Trello", "Importa tu bóveda Obsidian, etiqueta notas en el chat y mantén un tablero Kanban actualizado por tus agentes."],
      ["¿Cuota agotada? Cambio automático con la misma memoria", "Cuando una cuenta se agota, Noyau pasa a otra cuenta o motor sin perder el hilo ni la memoria compartida."],
      ["Los agentes hablan entre sí", "En el mapa en vivo, cada mensaje va de un agente a otro: una pregunta, su respuesta y una revisión delegada."],
      ["Toda tu máquina en un mapa", "Agentes, servicios, crons y API externas conectados. Si un servicio cae, el agente lo repara y vuelve a verde."],
      ["Espacios aislados multiusuario y plugins", "Invita a tu familia o equipo con aislamiento Linux bwrap por miembro, además de Calendario, Compras y Presupuesto."],
      ["Y en tu bolsillo (+ Ctrl+K IA)", "Escanea este código para probar en móvil. En casa, Noyau se instala con un comando y se controla por voz o Ctrl+K."],
    ],
    pocket: "Ya estás aquí: en casa, Noyau se instala con un comando y se controla desde este teléfono o con Ctrl+K.",
    label: "Visita guiada", prev: "Anterior", next: "Siguiente", pause: "Pausa", play: "Reanudar", close: "Cerrar la visita", restart: "Volver a ver", install: "Instalar Noyau", copy: "Copiar", copied: "Copiado", of: "de",
  },
  de: {
    steps: [
      ["Alle KIs an einem Ort vernetzt", "Verbinde Claude Code, Codex, Gemini, Antigravity oder Ollama: Das Dashboard zeigt Agenten, Projekte und Live-Kontingente."],
      ["Obsidian-Notizen & Trello-ähnliche Todos", "Importiere deinen Obsidian-Vault, markiere Notizen im Chat und halte ein Kanban-Board synchron mit deinen Agenten."],
      ["Kontingent voll? Auto-Wechsel mit Gedächtnis", "Ist ein Konto erschöpft, wechselt Noyau automatisch auf ein anderes Konto oder Modell – mit demselben Gedächtnis."],
      ["Die Agenten reden miteinander", "Auf der Live-Karte geht jede Nachricht von einem Agenten zum anderen: Frage, Antwort und delegiertes Review."],
      ["Dein ganzer Rechner auf einer Karte", "Agenten, Dienste, Crons, APIs: alles verbunden. Fällt ein Dienst aus, liest ein Agent die Logs und repariert ihn."],
      ["Mehrbenutzer-Sandboxen & Plugins", "Lade Familie oder Team mit Linux-bwrap-Isolation pro Mitglied sowie Kalender, Einkäufen und Budget ein."],
      ["Und in deiner Tasche (+ Strg+K KI)", "Scanne diesen Code für die Handy-Demo. Zu Hause installiert sich Noyau mit einem Befehl und lässt sich per Strg+K steuern."],
    ],
    pocket: "Du bist schon da: Zu Hause installiert sich Noyau mit einem Befehl und lässt sich per Handy oder Strg+K steuern.",
    label: "Rundgang", prev: "Zurück", next: "Weiter", pause: "Pause", play: "Fortsetzen", close: "Rundgang schließen", restart: "Noch einmal", install: "Noyau installieren", copy: "Kopieren", copied: "Kopiert", of: "von",
  },
};

// Où aller et quoi éclairer à chaque étape : sélecteur + extrait de texte, ou scène de la carte vivante (map-demo.js).
const TARGETS = [
  { url: "?", selector: "[data-tour='quotas']", ms: 8000 },
  { url: "?view=todos", selector: ".todos-board, .todo-board, .page", ms: 8000 },
  { url: `?session=${STORY_SESSION}`, selector: ".agent-chat-incident", text: ["Quota Claude atteint", "Claude quota reached"], ms: 8000 },
  { url: "?view=map&mode=room&scope=all&project=helix", selector: null, scene: "talk", ms: 10000 },
  { url: "?view=map&project=atlas", selector: null, scene: "machine", focus: "ext:worker", ms: 10000 },
  { url: "?view=admin&section=comptes", selector: ".nyadm-list details", text: "Noa", open: true, inner: ".nyadm-note", ms: 8000 },
  { url: "?", selector: null },
];
// La carte relit ses données en continu pendant une scène, pour que les paquets et la réparation se voient en direct.
const SCENE_TICK_MS = 700;

const STYLE = `
.demo-tour{position:fixed;left:16px;bottom:calc(env(safe-area-inset-bottom) + 16px);z-index:2147483001;width:min(380px,calc(100vw - 32px));padding:16px 16px 14px;border-radius:18px;background:rgba(12,16,14,.97);color:#e8ede9;border:1px solid rgba(184,255,94,.4);box-shadow:0 18px 50px rgba(0,0,0,.5);font:400 14px/1.45 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.demo-tour header{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;color:#8d978f}
.demo-tour header b{color:#b8ff5e;font-weight:600}
.demo-tour header .x{margin-left:auto;border:0;background:none;color:inherit;font:inherit;font-size:20px;line-height:1;cursor:pointer;padding:2px 6px;border-radius:8px}
.demo-tour h2{margin:0 0 6px;font-size:17px;line-height:1.25;font-weight:650;color:#f3f7f4;letter-spacing:-.01em}
.demo-tour p{margin:0;color:#b9c2bc}
.demo-tour .bar{height:3px;margin:14px 0 12px;border-radius:3px;background:rgba(232,237,233,.12);overflow:hidden}
.demo-tour .bar i{display:block;height:100%;width:0;background:#b8ff5e;border-radius:3px}
.demo-tour .bar.run i{animation:demo-tour-fill var(--demo-tour-ms) linear forwards}
.demo-tour .bar.paused i{animation-play-state:paused}
@keyframes demo-tour-fill{to{width:100%}}
.demo-tour nav{display:flex;align-items:center;gap:8px}
.demo-tour nav button,.demo-tour a.cta{min-height:36px;padding:0 14px;border-radius:999px;border:1px solid rgba(232,237,233,.25);background:transparent;color:#e8ede9;font:600 13px/1 inherit;font-family:inherit;cursor:pointer;display:inline-flex;align-items:center;text-decoration:none;white-space:nowrap}
.demo-tour nav .next,.demo-tour a.cta{margin-left:auto;background:#b8ff5e;border-color:#b8ff5e;color:#0a0d0c}
.demo-tour nav button:disabled{opacity:.35;cursor:default}
.demo-tour .phone{display:flex;gap:14px;align-items:center;margin-top:12px}
.demo-tour .phone svg{flex:none;width:112px;height:112px;border-radius:10px;background:#fff;padding:6px}
.demo-tour .phone code{display:block;padding:8px 10px;border-radius:10px;background:rgba(232,237,233,.07);font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#d6ddd8;word-break:break-all}
.demo-tour .phone .copy{margin-top:6px;border:0;background:none;color:#b8ff5e;font:600 12px/1 inherit;font-family:inherit;cursor:pointer;padding:4px 0}
.demo-tour-spot{scroll-margin-top:72px;outline:2px solid #b8ff5e !important;outline-offset:4px;border-radius:12px;box-shadow:0 0 0 8px rgba(184,255,94,.16),0 0 40px rgba(184,255,94,.25) !important;transition:outline-color .3s,box-shadow .3s;scroll-margin:120px}
html[data-demo-tour] .demo-banner{display:none}
@media (max-width:720px){.demo-tour{left:10px;right:10px;width:auto;bottom:calc(env(safe-area-inset-bottom) + 10px);padding:14px}.demo-tour h2{font-size:16px}.demo-tour .phone svg{display:none}}
@media (prefers-reduced-motion:reduce){.demo-tour .bar.run i{animation:none;width:100%}}
`;

// Espagnol et allemand gardent les données de démo anglaises : les textes ciblés (TARGETS) restent ceux de l'anglais.
export const tourCopy = (language = "") => COPY[String(language).slice(0, 2).toLowerCase()] || COPY.en;
export const TOUR_STEPS = TARGETS.length;

function qrSvg(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

// Cherche l'élément le plus profond qui correspond, en réessayant le temps que la vue se charge.
// Le fil d'un agent suit le bas tant qu'aucun défilement ne vient de l'utilisateur : une molette simulée l'en décroche.
function reveal(element) {
  element.closest(".agent-chat-feed")?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }));
  // Au téléphone la carte couvre le bas de l'écran : l'élément monte en haut plutôt qu'au centre.
  element.scrollIntoView({ block: narrow() ? "start" : "center", behavior: "auto" });
}

const narrow = () => matchMedia("(max-width: 720px)").matches;

// A step without text matches any node of its selector.
function matchTarget({ selector, text, within = document }) {
  const found = [...within.querySelectorAll(selector)].filter((node) => [text ?? ""].flat().some((part) => node.textContent.includes(part)) && !node.closest(".demo-tour"));
  return found[found.length - 1] || null;
}

function findTarget(target, tries = 30) {
  return new Promise((resolve) => {
    const look = (left) => {
      const found = matchTarget(target);
      if (found) return resolve(found);
      if (left <= 0) return resolve(null);
      setTimeout(() => look(left - 1), 150);
    };
    look(tries);
  });
}

export function startDemoTour({ language = LANGUAGE } = {}) {
  try { sessionStorage.setItem("noyau:demo-tour-seen", "1"); } catch {}
  document.querySelector(".demo-tour")?.remove();
  const copy = tourCopy(language);
  if (!document.getElementById("demo-tour-style")) {
    const style = document.createElement("style");
    style.id = "demo-tour-style";
    style.textContent = STYLE;
    document.head.append(style);
  }
  const card = document.createElement("section");
  card.className = "demo-tour";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-live", "polite");
  document.body.append(card);
  document.documentElement.dataset.demoTour = "on";

  let index = 0;
  let paused = false;
  let timer = null;
  let startedAt = 0;
  let remaining = STEP_MS;
  let spot = null;
  let ticker = null;
  let keeper = null;

  const clearSpot = () => { clearInterval(keeper); keeper = null; spot?.classList.remove("demo-tour-spot"); spot = null; };
  // React rewrites className on re-render (and may swap the node): put the highlight back for as long as the step lasts.
  const keepSpot = (target) => {
    keeper = setInterval(() => {
      if (!spot) return;
      if (!spot.isConnected && !target.inner) spot = matchTarget(target) || spot;
      if (spot.isConnected && !spot.classList.contains("demo-tour-spot")) spot.classList.add("demo-tour-spot");
    }, 200);
  };
  const stopScene = () => { clearInterval(ticker); ticker = null; setDemoScene(null); };
  const close = () => { clearTimeout(timer); stopScene(); clearSpot(); card.remove(); delete document.documentElement.dataset.demoTour; window.removeEventListener("keydown", onKey); };
  const schedule = (ms) => { clearTimeout(timer); startedAt = Date.now(); remaining = ms; if (index < TARGETS.length - 1 && !paused) timer = setTimeout(() => show(index + 1), ms); };

  async function show(next) {
    index = Math.max(0, Math.min(TARGETS.length - 1, next));
    const target = TARGETS[index];
    const [title, text] = copy.steps[index];
    const last = index === TARGETS.length - 1;
    const demoUrl = new URL(location.href);
    demoUrl.search = "?tour=1";
    card.innerHTML = `<header><b></b><span></span><button type="button" class="x"></button></header><h2></h2><p></p>${last ? `<div class="phone">${qrSvg(demoUrl.toString())}<div><code></code><button type="button" class="copy"></button></div></div>` : ""}<div class="bar"><i></i></div><nav><button type="button" class="prev"></button>${last ? `<button type="button" class="again"></button><a class="cta" target="_blank" rel="noopener"></a>` : `<button type="button" class="toggle"></button><button type="button" class="next"></button>`}</nav>`;
    const $ = (selector) => card.querySelector(selector);
    $("header b").textContent = copy.label;
    $("header span").textContent = `${index + 1} ${copy.of} ${TARGETS.length}`;
    $(".x").textContent = "×"; $(".x").setAttribute("aria-label", copy.close); $(".x").onclick = close;
    // Au téléphone le QR code est masqué (@media 720px) : texte sans « Scanne ce code ».
    $("h2").textContent = title; $("p").textContent = last && narrow() ? copy.pocket : text;
    $(".prev").textContent = copy.prev; $(".prev").disabled = index === 0; $(".prev").onclick = () => show(index - 1);
    if (last) {
      $("code").textContent = INSTALL;
      $(".copy").textContent = copy.copy;
      $(".copy").onclick = () => navigator.clipboard?.writeText(INSTALL).then(() => { $(".copy").textContent = copy.copied; }).catch(() => {});
      $(".again").textContent = copy.restart; $(".again").onclick = () => { paused = false; show(0); };
      $(".cta").textContent = copy.install; $(".cta").href = `${REPO_URL}#install`;
      $(".bar").style.visibility = "hidden";
    } else {
      $(".toggle").textContent = paused ? copy.play : copy.pause;
      $(".toggle").onclick = togglePause;
      $(".next").textContent = copy.next; $(".next").onclick = () => show(index + 1);
      const bar = $(".bar");
      bar.classList.add("run");
      if (paused) bar.classList.add("paused");
    }
    const ms = target.ms || STEP_MS;
    card.style.setProperty("--demo-tour-ms", `${ms}ms`);
    clearSpot();
    stopScene();
    if (target.scene) {
      setDemoScene(target.scene);
      ticker = setInterval(() => window.dispatchEvent(new CustomEvent("noyau:map-refresh")), SCENE_TICK_MS);
    }
    // Au téléphone la fiche du nœud couvrirait la carte : on zoome seulement sur la zone utile.
    const url = target.focus ? `${target.url}&focus=${encodeURIComponent(target.focus)}&panel=${narrow() ? 0 : 1}&zoom=${narrow() ? 1.2 : 1.25}` : target.url;
    window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url } }));
    schedule(ms);
    if (!target.selector) return;
    const shown = index;
    let element = await findTarget(target);
    if (!element || shown !== index) return;
    if (target.open && element.tagName === "DETAILS") element.open = true;
    if (target.inner) element = await findTarget({ selector: target.inner, text: "", within: element });
    if (!element || shown !== index) return;
    spot = element;
    element.classList.add("demo-tour-spot");
    keepSpot(target);
    reveal(element);
    // La vue peut encore bouger en se posant (fil qui charge, panneau qui s'ouvre) : on recentre si besoin.
    for (const delay of [600, 1400]) setTimeout(() => {
      if (spot !== element) return;
      const box = element.getBoundingClientRect();
      if (box.top < 60 || (narrow() ? box.top > innerHeight * 0.4 : box.bottom > innerHeight - 80)) reveal(element);
    }, delay);
  }

  function togglePause() {
    paused = !paused;
    const bar = card.querySelector(".bar");
    const toggle = card.querySelector(".toggle");
    if (toggle) toggle.textContent = paused ? copy.play : copy.pause;
    if (paused) { clearTimeout(timer); remaining -= Date.now() - startedAt; bar?.classList.add("paused"); }
    else { bar?.classList.remove("paused"); schedule(Math.max(800, remaining)); }
  }

  function onKey(event) {
    if (event.key === "Escape") close();
    else if (event.key === "ArrowRight" && !event.target.closest?.("input,textarea,[contenteditable]")) show(index + 1);
    else if (event.key === "ArrowLeft" && !event.target.closest?.("input,textarea,[contenteditable]")) show(index - 1);
  }
  window.addEventListener("keydown", onKey);
  show(0);
  return { close, show: (step) => show(step), get index() { return index; } };
}
