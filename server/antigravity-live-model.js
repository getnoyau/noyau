// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// agy writes /model into its global settings: the previous default is put back so other agents keep theirs.
async function keepGlobalDefault(file, work) {
  const before = await fs.readFile(file, "utf8").catch(() => null);
  try { return await work(); }
  finally {
    if (before !== null) {
      const after = await fs.readFile(file, "utf8").catch(() => null);
      if (after !== before) { const tmp = `${file}.${process.pid}.tmp`; await fs.writeFile(tmp, before, { mode: 0o600 }); await fs.rename(tmp, file); }
    }
  }
}

// Switches a running Antigravity agent like typing "/model <id>": no relaunch, no replayed prompt.
export async function applyAntigravityLiveModel({ tmux, id, model, label, wait = delay, settingsFile = path.join(os.homedir(), ".gemini", "antigravity-cli", "settings.json") }) {
  if (!/^[\w.-]+$/.test(String(model || ""))) throw new Error("Modèle Antigravity invalide : aucun changement appliqué.");
  const confirmations = (screen) => [...String(screen || "").matchAll(/Model set to ([^\n]+)/g)].map((match) => match[1].trim());
  await keepGlobalDefault(settingsFile, async () => {
    const seen = confirmations(await tmux.captureVisible(id)).length;
    await tmux.sendKeys(id, [{ literal: `/model ${model}` }]);
    await wait(900);
    await tmux.sendKeys(id, [{ key: "Enter" }]);
    let confirmed = "";
    for (let attempt = 0; attempt < 6 && !confirmed; attempt += 1) {
      await wait(500);
      const found = confirmations(await tmux.captureVisible(id));
      confirmed = found.length > seen ? found.at(-1) : "";
    }
    if (!confirmed || (label && !confirmed.toLowerCase().startsWith(String(label).toLowerCase()))) {
      await tmux.sendKeys(id, [{ key: "Escape" }]).catch(() => {});
      throw new Error("Antigravity n'a pas confirmé le changement de modèle ; vérifie le terminal.");
    }
  });
}
