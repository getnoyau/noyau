// SPDX-License-Identifier: AGPL-3.0-only
// Page de connexion locale : trouve le serveur, le démarre ou en prend un autre.
const EN = {
  title: "Connect to Noyau",
  lead: "The app opens your Noyau server: this machine's, WSL2's or another computer's.",
  localHint: "Looks for Noyau on port 4242 of this machine.",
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
  "Démarrer Noyau dans WSL": "Start Noyau in WSL",
  "Installer Noyau (WSL2)": "Install Noyau (WSL2)",
  "Démarrer Noyau sur cette machine": "Start Noyau on this machine",
  "Installer Noyau": "Install Noyau",
};
const FR = { forget: "Oublier", searching: "Recherche…", notFound: "Aucun Noyau ne répond sur cette machine.", starting: "Démarrage de Noyau… (jusqu'à une minute)", retrying: "Serveur injoignable, nouvel essai dans {0} s…" };
const english = /^en\b/i.test(navigator.language || "");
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
// Serveur enregistré mais injoignable (veille, redémarrage) : nouvel essai régulier, sans clic.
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
  $("server").value = state.server || "";
  $("version").textContent = `Noyau desktop ${state.version}`;
  renderRecent(state.recent || []);
  const local = state.local;
  if (local) {
    $("local").hidden = false;
    $("local-title").textContent = english ? "This machine" : "Cette machine";
    $("start").textContent = t(local.label);
  }
  if (state.error && state.server) scheduleRetry(state.server);
}

$("form").addEventListener("submit", (event) => { event.preventDefault(); clearInterval(retryTimer); connect($("server").value); });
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
