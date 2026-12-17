// SPDX-License-Identifier: AGPL-3.0-only
// Scripts of the homepage scenes, played on a canvas by film.js: what is shown, when, where the camera and the cursor go.
// Captures and element boxes come from scripts/site-film/capture.mjs. Every position is in world units: one app pixel of the main window.
import fs from "node:fs";
import { ENGINE_BRANDS } from "../../packages/shared/engine-brands.js";

const BOXES = JSON.parse(fs.readFileSync(new URL("./film-boxes.json", import.meta.url), "utf8"));
const APP = [0, 0, 1200, 750];
const at = ([x, y, w, h], dx = 0.5, dy = 0.5) => [Math.round(x + w * dx), Math.round(y + h * dy)];
const grow = ([x, y, w, h], px, py = px) => [x - px, y - py, w + px * 2, h + py * 2];

// Text of each terminal: one array per line, [colour, text] runs. "box" frames the line. Their interface is in English in every language.
const d = (text) => ["d", text], w = (text) => ["w", text];
const TERMINALS = [
  { engine: "gemini", title: "~/lumen — gemini", at: [0.02, 0.05, 0.42], small: [-0.04, 0.02, 0.74], lines: [[["t", "Gemini CLI"]], [], [d("Tips for getting started:")], [d("1. Ask questions, edit files, or run commands.")], [], ["box", w("> Proofread the March newsletter")], [["g", "✓ "], w("ReadFile  newsletter/march.md")], [["g", "✓ "], w("Edit  newsletter/march.md")], [], [["b", "⠏ "], w("Checking the links "), d("(41s)")]] },
  { engine: "copilot", title: "~/infra — copilot", at: [0.56, 0.03, 0.42], small: [0.32, 0.13, 0.74], lines: [[["B", "GitHub Copilot CLI"]], [d("Describe a task to get started.")], [], ["box", w("❯ Fix the flaky billing test")], [["g", "● "], w("Read test/billing.test.js")], [["g", "● "], w("Run npm test -- billing")], [d("  └ 1 failed, 31 passed")], [], [["v", "◐ "], w("Thinking "), d("(Esc to cancel)")]] },
  { engine: "opencode", title: "~/orbit — opencode", at: [0.57, 0.52, 0.42], small: [0.3, 0.57, 0.74], lines: [[["B", "opencode"], d("  orbit:main")], [], ["box", w("Export invoices as PDF")], [d("→ Read "), w("src/invoices/export.js")], [d("← Edit "), w("src/invoices/pdf.js")], [d("$ "), w("npm test -- invoices")], [d("  22 passed")], [], [["o", "■ "], w("Build "), d("· 1m 33s")]] },
  { engine: "codex", title: "~/helix — codex", at: [0.01, 0.5, 0.42], small: [-0.06, 0.48, 0.74], lines: [["box", ["B", ">_ OpenAI Codex"]], [], ["box", w("› Add cursor pagination to /v2/events")], [w("• "), ["B", "Explored"]], [d("  └ Read events.js, cursor.js")], [w("• "), ["B", "Ran "], w("npm test -- events")], [d("  └ 14 passed")], [], [d("◦ "), w("Working "), d("(2m 08s)")]] },
  { engine: "claude", title: "~/atlas — claude", at: [0.29, 0.24, 0.42], small: [0.12, 0.31, 0.76], lines: [["box", ["o", "✻ "], w("Welcome to "), ["B", "Claude Code"], w("!")], [], ["box", w("> Add Apple Pay to checkout")], [["g", "● "], w("Read(src/ui/checkout.jsx)")], [d("  ⎿  Read 182 lines")], [["g", "● "], w("Bash(npm test)")], [d("  ⎿  48 passed")], [], [["o", "✻ Pondering… "], d("(1m 12s)")]] },
];
// The same note as a Markdown file of the vault, in the language of the captures.
const VAULT = {
  en: { title: "Atlas launch plan.md", lines: ["# Goals", "", "- [x] Freeze the v1 scope", "- [ ] Review the pricing page", "- [ ] Prepare the announcement"], typed: "- [ ] Record the demo" },
  fr: { title: "Plan de lancement Atlas.md", lines: ["# Objectifs", "", "- [x] Figer le périmètre de la v1", "- [ ] Relire la page tarifs", "- [ ] Préparer l'annonce"], typed: "- [ ] Enregistrer la démo" },
};

// Keys of a scene: d (seconds), wins (windows and the captures they show from a time), cam (framing from a time; null: the whole scene),
// cur (cursor arriving at a time, 1 = click), type (a field that fills up; [offset of the first line, line height, lines, width of the text]), fly (a card picked up and dropped), pop (an element lifted from its
// window), link (a pulse between two points), small (framing of the whole scene on a phone). say: the captions of the scene, in order.
const SCRIPTS = {
  merge: () => ({
    d: 13.5, merge: TERMINALS.map((item) => ({ ...item, brand: ENGINE_BRANDS[item.engine] })), small: [0, 0, 560, 620],
    wins: [{ shots: [["home", 0]], in: 7.1 }], say: [0.5, 3.4, 8.1],
    cam: [[9.4, [0, 40, 620, 400]], [11.6, null]],
  }),
  tasks: (b) => ({
    d: 13.5, small: [80, 60, 620, 640], say: [0.4, 3.9, 6.6, 9.7],
    wins: [{ shots: [["tasks-1", 0], ["tasks-2", 2.9], ["tasks-3", 3.6], ["tasks-4", 5.9], ["tasks-5", 9.1]] }],
    cam: [[0.5, [70, 70, 720, 440]], [3.7, [80, 190, 640, 400]], [6.4, grow(b["tasks-4"].review, 110, 60)], [8.2, [640, 440, 430, 270]], [9.3, [690, 0, 510, 480]], [12.4, null]],
    cur: [[0, 700, 560], [1.2, ...at(b["tasks-1"].input, 0.2), 1], [3.3, ...at(b["tasks-1"].add), 1], [4.7, ...at(b["tasks-3"].handle), 1], [5.9, ...at(b["tasks-4"].card, 0.1, 0.25)], [8.9, ...at(b["tasks-4"].pill), 1], [10.2, 640, 560]],
    type: [[1.4, 1.4, "tasks-2", b["tasks-2"].input, [0, 33, 1, 150]]],
    fly: [[4.8, 5.9, "tasks-3", b["tasks-3"].card, b["tasks-4"].card]],
    pop: [[6.8, 8.1, "tasks-4", b["tasks-4"].review, 1.12]],
  }),
  flows: (b) => ({
    d: 10.5, small: [70, 60, 560, 620], say: [0.4, 2.9, 5.3, 7.6],
    wins: [{ shots: [["flows-1", 0], ["flows-2", 2.5], ["flows-3", 4.8]] }],
    cam: [[0.6, [60, 260, 760, 470]], [2.6, [60, 110, 760, 470]], [5, [70, 90, 800, 470]], [7.4, [560, 150, 620, 330]], [9.4, null]],
    cur: [[0, 800, 640], [2.2, ...at(b["flows-1"].name, 0.3), 1], [4.5, ...at(b["flows-2"].apply), 1], [8, ...at(b["flows-3"].phases, 0.94, 0.8)]],
    pop: [[5.6, 7.3, "flows-3", b["flows-3"].phases, 1.04]],
  }),
  away: (b) => ({
    d: 11.5, small: [50, 50, 560, 620], say: [0.4, 4.4, 6.7, 9],
    wins: [{ shots: [["night-1", 0], ["night-2", 3.2], ["night-3", 4.1]] }],
    cam: [[0.5, [50, 60, 520, 330]], [4.2, null], [5.8, grow(b["night-3"].night, 20, 60)], [8.6, grow(b["night-3"].report, 20, 80)], [10.7, null]],
    cur: [[0, 520, 420], [1, ...at(b["night-1"].input, 0.3), 1], [3.8, ...at(b["night-1"].send), 1], [5.4, 620, 620]],
    type: [[1.2, 2, "night-2", b["night-2"].input, [2.5, 21.3, 2]]],
    pop: [[6.7, 8.4, "night-3", b["night-3"].night, 1.05], [9, 10.5, "night-3", b["night-3"].report, 1.05]],
  }),
  quota: (b) => ({
    d: 11, small: [90, 60, 600, 640], say: [0.4, 3.3, 5.6, 8.3],
    wins: [{ shots: [["quota-1", 0], ["quota-2", 4.9], ["quota-3", 7.9]] }],
    cam: [[0.6, grow(b["quota-1"].incident, 40, 130)], [5, grow(b["quota-2"].next, 24, 60)], [8, [600, 0, 540, 540]], [10.2, null]],
    cur: [[6.6, 760, 420], [7.7, ...at(b["quota-3"].trigger), 1], [9, 1120, 330]],
    pop: [[1.6, 4.6, "quota-1", b["quota-1"].incident, 1.08]],
  }),
  handoff: (b) => ({
    d: 12, small: [300, 30, 600, 690], say: [0.4, 5, 8.2],
    wins: [{ shots: [["talk-1", 0], ["talk-2", 3.2], ["talk-3", 4.8]] }],
    cam: [[0.5, [290, 130, 620, 400]], [3.3, [330, 400, 560, 340]], [4.9, null], [5.8, [90, 120, 700, 470]], [7.9, [830, 100, 370, 420]], [11, null]],
    cur: [[0, 800, 620], [1.1, ...at(b["talk-1"].role0), 1], [1.9, ...at(b["talk-1"].role2), 1], [2.7, ...at(b["talk-1"].role3), 1], [4.4, ...at(b["talk-2"].launch), 1], [6.4, 780, 560]],
    pop: [[8.8, 10.8, "talk-3", b["talk-3"].first, 1.08]],
  }),
  notes: (b, lang) => ({
    d: 12, small: [-60, 60, 620, 680], whole: [-70, 0, 1270, 770], say: [0.5, 4.2, 7.3, 9.6],
    wins: [{ shots: [["notes-1", 0], ["notes-2", 4.5], ["notes-3", 7.9]] }, { vault: { ...VAULT[lang], from: 1.4, to: 3.4 }, box: [-50, 330, 560, 340], in: 0.3, out: 7.3 }],
    cam: [[0.9, [-70, 310, 620, 380]], [3.8, [100, 200, 1060, 560]], [5.2, [600, 160, 500, 330]], [7.4, null], [8.6, [210, 20, 720, 290]], [11, null]],
    link: [[3.7, 4.7, [330, 560], at(b["notes-2"].added, 0, 0.5)]],
    cur: [[6, 560, 640], [7.6, 110, 730, 1], [9, 900, 420]],
    ring: [[4.7, 6.6, [b["notes-2"].added[0] - 32, b["notes-2"].added[1] - 1, 220, b["notes-2"].added[3] + 2]]],
  }),
  plugins: (b) => ({
    d: 10, small: [330, 130, 560, 620], say: [0.4, 3.1, 5.8],
    wins: [{ shots: [["plugins-1", 0], ["plugins-2", 3.1], ["plugins-3", 5.2]] }],
    cam: [[0.5, [340, 180, 830, 530]], [3.2, [340, 320, 830, 420]], [5.4, [700, 470, 500, 290]], [8.4, null]],
    cur: [[0, 900, 640], [1.6, ...at(b["plugins-1"].calendar, 0.5, 0.6)], [2.8, ...at(b["plugins-1"].installed), 1], [4.9, ...at(b["plugins-2"].toggle), 1], [6.2, 1010, 620]],
    pop: [[1.2, 2.2, "plugins-1", b["plugins-1"].calendar, 1.06], [6, 8.2, "plugins-3", b["plugins-3"].toast, 1.25]],
  }),
  team: (b) => ({
    d: 12, small: [320, 60, 620, 640], say: [0.4, 3.1, 7.1, 9.3],
    wins: [{ shots: [["people-1", 0], ["people-2", 2.9], ["people-3", 4.6], ["people-4", 7.9]] }],
    cam: [[0.6, [330, 130, 860, 330]], [3, [640, 370, 530, 340]], [6.4, [560, 50, 620, 380]], [8, grow(b["people-4"].list, 10, 60)], [11, null]],
    cur: [[0, 800, 620], [4.3, ...at(b["people-2"].agents), 1], [7.6, ...at(b["people-3"].ok), 1], [9, 900, 640]],
    pop: [[1.2, 2.7, "people-1", b["people-1"].request, 1.05]],
  }),
  phone: (b) => {
    // The phone stands in front of the same conversation on the desk: 390 × 844 app pixels drawn 340 wide.
    const box = [800, 30, 340, 736], scale = 340 / 390, on = (mark, ...place) => { const [x, y] = at(mark, ...place); return [Math.round(box[0] + x * scale), Math.round(box[1] + y * scale)]; };
    return {
      d: 11, small: [box[0] - 60, 0, 460, 800], whole: [0, -10, 1200, 800], touch: true, say: [0.4, 3.6, 6.4, 8.4],
      wins: [{ shots: [["phone-desk-1", 0], ["phone-desk-2", 6]], dim: 0.4 }, { shots: [["phone-1", 0], ["phone-2", 2.7], ["phone-3", 5.2]], box, phone: true, in: 0.2 }],
      cam: [[0.8, [740, 260, 460, 330]], [3, [740, 330, 460, 330]], [5.6, null]],
      cur: [[1.2, 960, 560], [2.4, ...on(b["phone-1"].reply), 1], [3.4, 990, 620], [4.9, ...on(b["phone-2"].yes), 1], [5.8, 1000, 700]],
    };
  },
};
export const SCENE_KEYS = Object.keys(SCRIPTS);
// Capture shown without script or with reduced motion: the state the scene ends on.
export const STILLS = { merge: "home", tasks: "tasks-4", flows: "flows-3", away: "night-3", quota: "quota-1", handoff: "talk-3", notes: "notes-2", plugins: "plugins-3", team: "people-4", phone: "phone-desk-2" };

// Data of the player for a language: scripts with their captions, and the address of every capture they use.
export function filmData(t, lang, media, worker) {
  const shown = media["film-home-" + lang + ".avif"] ? lang : "en";
  const shots = {};
  const scenes = SCENE_KEYS.map((key) => {
    const script = SCRIPTS[key](BOXES[shown], shown);
    for (const win of script.wins) for (const [name] of win.shots || []) shots[name] = media[`film-${name}-${shown}.avif`];
    return { key, whole: APP, ...script, say: script.say.map((time, i) => [time, t.says[key][i]]) };
  });
  return { scenes, shots, worker, logo: media["film-logo.avif"] };
}
export const stillOf = (key, lang, media) => media[`film-${STILLS[key]}-${lang}.avif`] || media[`film-${STILLS[key]}-en.avif`];
