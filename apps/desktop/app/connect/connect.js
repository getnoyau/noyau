// SPDX-License-Identifier: AGPL-3.0-only
// Local connect page: finds the server, starts it or picks another one.
const EN = {
  title: "Connect to Noyau",
  lead: "The app opens your Noyau server: this machine's, WSL2's or another computer's.",
  setupTitle: "Noyau server required (PC & phone)",
  setupBody: "This app is a remote control for your Noyau server. To run your agents and reach them from your phone (iOS / Android), install the server on this computer in one command — or connect to an existing server below.",
  copyCmd: "Copy",
  copied: "Copied!",
  installSteps: "1. Open a terminal and paste this command. 2. Come back here and click Search: both your PC and your phone can connect right away.",
  localHint: "Looks for Noyau on port 4242 of this machine.",
  localHintReady: "Start the server on this machine; once open, scan its QR code from the mobile app to link your phone.",
  installGuide: "Install guide",
  discover: "Search",
  other: "Other server",
  connect: "Connect",
  otherHint: "Tailscale, local network or public address. A self-signed certificate is asked once, then pinned.",
  recent: "Recent servers",
  forget: "Forget",
  searching: "Searching…",
  notFound: "No Noyau answers on this machine.",
  starting: "Starting Noyau… (up to a minute)",
  retrying: "Server unreachable, retrying in {0} s…",
  localNetwork: "Open Local Network settings",
  "Démarrer Noyau dans WSL": "Start Noyau in WSL",
  "Installer Noyau (WSL2)": "Install Noyau (WSL2)",
  "Démarrer Noyau sur cette machine": "Start Noyau on this machine",
  "Installer Noyau": "Install Noyau",
};
const FR = { forget: "Oublier", copied: "Copié !", installGuide: "Guide d'installation", localHintReady: "Démarre le serveur sur cette machine ; une fois ouvert, scanne son QR code depuis l'app mobile pour relier ton téléphone.", searching: "Recherche…", notFound: "Aucun Noyau ne répond sur cette machine.", starting: "Démarrage de Noyau… (jusqu'à une minute)", retrying: "Serveur injoignable, nouvel essai dans {0} s…" };
// English everywhere except French systems (same rule as main.cjs).
const english = !/^fr\b/i.test(navigator.language || "");
const t = (key, ...args) => String((english ? EN[key] : FR[key]) ?? key).replace(/\{(\d)\}/g, (_, index) => args[index]);
const $ = (id) => document.getElementById(id);
const api = window.noyauConnect;

if (english) {
  document.documentElement.lang = "en";
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = EN[node.dataset.t] || node.textContent;
}

function busy(on, message = "") {
  for (const button of document.querySelectorAll("button")) button.disabled = on;
  $("status").textContent = message;
}

function showError(message) {
  $("error").hidden = !message;
  $("error").textContent = message || "";
}

async function connect(server) {
  busy(true);
  const result = await api.connect(server);
  busy(false);
  if (!result.ok) showError(result.error);
}

function renderRecent(recent) {
  $("recent-wrap").hidden = !recent.length;
  $("recent").replaceChildren(...recent.map((server) => {
    const item = document.createElement("li");
    const open = Object.assign(document.createElement("button"), { type: "button", className: "link", textContent: server });
    open.addEventListener("click", () => connect(server));
    const forget = Object.assign(document.createElement("button"), { type: "button", textContent: t("forget") });
    forget.addEventListener("click", async () => { await api.forget(server); init(); });
    item.append(open, forget);
    return item;
  }));
}

let retryTimer = null;
// Saved server unreachable (sleep, restart): retry regularly, without a click.
function scheduleRetry(server, seconds = 10) {
  clearInterval(retryTimer);
  let left = seconds;
  retryTimer = setInterval(() => {
    left -= 1;
    if (left > 0) { $("status").textContent = t("retrying", left); return; }
    clearInterval(retryTimer);
    connect(server);
  }, 1000);
}

async function init() {
  const state = await api.state();
  showError(state.error);
  $("local-network").hidden = !state.localNetworkBlocked;
  $("server").value = state.server || "";
  $("version").textContent = `Noyau desktop ${state.version}`;
  renderRecent(state.recent || []);
  const local = state.local;
  if (local) {
    const needsInstall = local.kind === "install";
    $("setup-callout").hidden = !needsInstall;
    $("install-box").hidden = !needsInstall;
    $("local").hidden = false;
    $("local-title").textContent = needsInstall
      ? (english ? "Install the server on this machine" : "Installer le serveur sur cette machine")
      : (english ? "This machine" : "Cette machine");
    if (needsInstall) {
      $("install-cmd").textContent = state.platform === "win32"
        ? "irm https://getnoyau.com/install.ps1 | iex"
        : "curl -fsSL https://getnoyau.com/install.sh | bash";
      $("start").textContent = t("installGuide");
      $("start").classList.remove("primary");
      $("discover").classList.add("primary");
    } else {
      $("local-hint").textContent = t("localHintReady");
      $("start").textContent = t(local.label);
      $("start").classList.add("primary");
      $("discover").classList.remove("primary");
    }
  }
  if (state.error && state.server) scheduleRetry(state.server);
}

$("copy-cmd").addEventListener("click", async () => {
  const cmd = $("install-cmd").textContent;
  try {
    await navigator.clipboard.writeText(cmd);
    $("copy-cmd").textContent = t("copied");
    setTimeout(() => { $("copy-cmd").textContent = english ? EN.copyCmd : "Copier"; }, 2000);
  } catch { /* user can select the code block */ }
});
$("form").addEventListener("submit", (event) => { event.preventDefault(); clearInterval(retryTimer); connect($("server").value); });
$("local-network").addEventListener("click", () => api.openLocalNetworkSettings());
$("discover").addEventListener("click", async () => {
  clearInterval(retryTimer);
  busy(true, t("searching"));
  const found = await api.discover();
  busy(false, found ? "" : t("notFound"));
  if (found) connect(found);
});
$("start").addEventListener("click", async () => {
  clearInterval(retryTimer);
  busy(true, t("starting"));
  const result = await api.startLocal();
  busy(false);
  if (!result.ok) showError(result.error);
});

init();
