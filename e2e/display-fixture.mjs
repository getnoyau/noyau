// SPDX-License-Identifier: AGPL-3.0-only
// Réponse riche partagée par les tests d'affichage (code, encadrés, tâches, tableau).
export const richReply = [
  "Voici le correctif.",
  "",
  "```js:src/app.js",
  "export function total(items) {",
  "  // somme des montants",
  "  return items.reduce((sum, item) => sum + item.amount, 0);",
  "}",
  "```",
  "",
  "```bash",
  "npm test && git push origin main",
  "```",
  "",
  "> [!WARNING]",
  "> La migration supprime l'ancienne table.",
  "",
  "> [!TIP]",
  "> Lance `npm run build` avant de pousser.",
  "",
  "- [x] Tests unitaires",
  "- [ ] Captures",
  "",
  "| Fichier | Lignes |",
  "|---|---|",
  "| src/app.js | +12 |",
  "| src/app.css | -3 |",
].join("\n");

export async function openRich(page, { theme = "noyau", width = 1280, height = 900, messages } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ richReply, messages }) => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "idle";
    window.fixtureMessages = messages || [
      { direction: "in", kind: "founder", text: "Corrige le calcul du total", at: 1700000000000 },
      { direction: "out", kind: "reply", text: richReply, at: 1700000001000 },
    ];
  }, { richReply, messages });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
}
