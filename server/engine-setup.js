// SPDX-License-Identifier: AGPL-3.0-only
// Accueil d'un moteur affiché dans le terminal (thème, conditions d'utilisation, consentement aux données, connexion) :
// Noyau ne l'accepte pas à la place de l'utilisateur, il le signale dans le fil.
const SCREENS = [
  { engine: "antigravity", step: "terms", test: /Terms of Service & Data Use[\s\S]*(?:Navigate|Toggle)/ },
  { engine: "antigravity", step: "theme", test: /Welcome to Antigravity CLI![\s\S]*Choose your color scheme[\s\S]*Navigate/ },
  { engine: "claude", step: "code", test: /Paste code here if prompted/ },
  { engine: "claude", step: "login", test: /Select login method:[\s\S]*Claude account with subscription/ },
];
const SIGN_IN_URL = /^https:\/\/(?:claude\.ai|console\.anthropic\.com|platform\.claude\.com)\/[\w/.\-?=&%#~+:]*$/;
// Les codes de Claude sont du base64url avec un « # » au milieu : rien qui puisse devenir une commande.
const CODE = /^[\w\-#.~]{8,500}$/;

export function engineSetupPending(pane, assistant) {
  const text = String(pane || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  const engine = assistant === "claude-design" ? "claude" : assistant;
  const screen = SCREENS.find((item) => item.engine === engine && item.test.test(text));
  if (!screen) return null;
  const url = screen.step === "code" ? signInUrl(text) : null;
  return { engine: screen.engine, step: screen.step, ...(url ? { url } : {}) };
}

// L'adresse est coupée sur plusieurs lignes par la largeur du terminal : on la recolle jusqu'à la consigne suivante.
function signInUrl(text) {
  const start = text.lastIndexOf("https://");
  if (start < 0) return null;
  const end = text.indexOf("Paste code", start);
  const url = text.slice(start, end < 0 ? undefined : end).replace(/\s+/g, "");
  return SIGN_IN_URL.test(url) ? url : null;
}

// Touches envoyées pour une étape de connexion Claude ; null si l'écran ne correspond pas ou si le code est invalide.
export function claudeSignInKeys(setup, action, code = "") {
  if (setup?.engine !== "claude") return null;
  if (action === "subscription" && setup.step === "login") return [{ key: "Enter" }];
  const clean = String(code || "").trim();
  if (action === "code" && setup.step === "code" && CODE.test(clean)) return [{ literal: clean }, { key: "Enter" }];
  return null;
}
