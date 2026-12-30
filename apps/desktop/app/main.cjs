// SPDX-License-Identifier: AGPL-3.0-only
// Noyau desktop: a native window on a Noyau server (this machine, WSL2 or remote).
// The server is not bundled: it drives tmux and native modules, and must outlive the window.
const { app, BrowserWindow, Menu, Tray, Notification, dialog, globalShortcut, ipcMain, nativeImage, net, protocol, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.cjs");
const local = require("./local-server.cjs");
const { createDesktopE2e } = require("./e2e.cjs");

const PROTOCOL = "noyau";
const ICON = path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png");
const CONNECT_PAGE = path.join(__dirname, "connect", "index.html");
// French on French systems, English elsewhere (same rule as the connect page).
const L = (en, fr) => (/^fr\b/i.test(app.getLocale()) ? fr : en);
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");

let settings = lib.cleanSettings({});
let mainWindow = null;
let tray = null;
let quitting = false;
let pendingLink = null;
let lastError = "";
let localNetworkBlocked = false;
let e2e = null;

function loadSettings() {
  try { settings = lib.parseSettings(fs.readFileSync(settingsFile(), "utf8")); } catch { settings = lib.cleanSettings({}); }
}
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}

// --- Window -------------------------------------------------------------

function createWindow() {
  const bounds = settings.bounds || { width: 1360, height: 900 };
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 380,
    minHeight: 480,
    show: false,
    title: "Noyau",
    icon: ICON,
    backgroundColor: "#0a0d0c",
    autoHideMenuBar: process.platform !== "darwin",
    // Default background throttling: hidden in the tray, the page knows it and stops drawing and polling. Alerts still come, pushed over its WebSocket.
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  if (settings.maximized) mainWindow.maximize();
  mainWindow.once("ready-to-show", () => mainWindow.show());
  const remember = () => {
    if (!mainWindow || mainWindow.isMinimized()) return;
    settings.maximized = mainWindow.isMaximized();
    if (!settings.maximized) settings.bounds = mainWindow.getBounds();
    saveSettings();
  };
  mainWindow.on("resize", debounce(remember, 500));
  mainWindow.on("move", debounce(remember, 500));
  mainWindow.on("close", (event) => {
    // Closing keeps Noyau in the tray: alerts keep arriving.
    if (quitting || process.platform === "linux" && !tray) return;
    if (process.platform === "darwin" || settings.closeToTray) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on("focus", () => mainWindow.flashFrame(false));

  const contents = mainWindow.webContents;
  contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith("file:")) return; // -3: navigation aborted
    localNetworkBlocked = lib.localNetworkBlocked({ platform: process.platform, code, url });
    lastError = localNetworkBlocked
      ? L(`macOS keeps Noyau off the local network, so ${new URL(url).host} cannot be reached. Allow Noyau in System Settings › Privacy & Security › Local Network, then connect again.`, `macOS interdit le réseau local à Noyau : ${new URL(url).host} est injoignable. Autorise Noyau dans Réglages Système › Confidentialité et sécurité › Réseau local, puis reconnecte-toi.`)
      : `${description} (${url})`;
    showConnect();
  });
  contents.on("render-process-gone", (_event, details) => { lastError = L(`The page stopped (${details.reason}).`, `La page s'est arrêtée (${details.reason}).`); showConnect(); });
  contents.on("context-menu", (_event, params) => contextMenu(params));
  contents.on("did-create-window", (child) => child.webContents.on("context-menu", (_event, params) => contextMenu(params, child)));
}

// Every window, the ones a page opens included: only the Noyau server stays in the app, the rest goes to the browser.
function guardNavigation(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (lib.staysInApp(settings.server, url)) {
      return { action: "allow", overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } } };
    }
    openExternal(url);
    return { action: "deny" };
  });
  // Server redirects are left alone: single sign-on goes through the identity provider and comes back.
  contents.on("will-navigate", (event, url) => {
    if (lib.staysInApp(settings.server, url)) return;
    if (contents === mainWindow?.webContents && lib.isConnectPage(url, CONNECT_PAGE)) return;
    event.preventDefault();
    openExternal(url);
    // A blank tab whose page opened in the browser has nothing left to show.
    if (contents !== mainWindow?.webContents && contents.getURL() === "about:blank") setImmediate(() => { if (!contents.isDestroyed()) contents.close(); });
  });
}

function contextMenu(params, win = mainWindow) {
  const items = [];
  if (params.misspelledWord) {
    for (const word of params.dictionarySuggestions.slice(0, 5)) items.push({ label: word, click: () => win.webContents.replaceMisspelling(word) });
    if (items.length) items.push({ type: "separator" });
  }
  if (params.linkURL) items.push({ label: L("Open link in browser", "Ouvrir le lien dans le navigateur"), click: () => openExternal(params.linkURL) }, { label: L("Copy link", "Copier le lien"), click: () => require("electron").clipboard.writeText(params.linkURL) }, { type: "separator" });
  if (params.isEditable) items.push({ role: "cut", label: L("Cut", "Couper") }, { role: "copy", label: L("Copy", "Copier") }, { role: "paste", label: L("Paste", "Coller") }, { role: "selectAll", label: L("Select all", "Tout sélectionner") });
  else if (params.selectionText) items.push({ role: "copy", label: L("Copy", "Copier") });
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

function openExternal(url) {
  if (/^(https?|mailto):/i.test(url) || lib.isRemoteControlLink(url)) shell.openExternal(url);
}

function showWindow() {
  if (!mainWindow) createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function showConnect() {
  if (!mainWindow) createWindow();
  mainWindow.loadFile(CONNECT_PAGE);
}

async function openServer(server) {
  settings = lib.rememberServer(settings, server);
  saveSettings();
  lastError = "";
  localNetworkBlocked = false;
  if (!mainWindow) createWindow();
  buildMenu();
  // Noyau Connect: the window only loads once the end-to-end channel is up, or after an explicit choice to go without it.
  const result = await e2e.prepare(server);
  if (result.mode === "blocked") {
    lastError = L(`The key of ${new URL(server).host} no longer matches the saved one: connection blocked, Noyau Connect could read the traffic. Compare the fingerprint in Administration › Noyau Connect on the machine, then remove this server from the list to trust the new key.`, `La clé de ${new URL(server).host} ne correspond plus à celle retenue : connexion bloquée, Noyau Connect pourrait lire le trafic. Compare l'empreinte dans Administration › Noyau Connect sur la machine, puis retire ce serveur de la liste pour faire confiance à la nouvelle clé.`);
    showConnect();
    return;
  }
  if (result.mode === "unavailable") {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: "warning", buttons: [L("Cancel", "Annuler"), L("Continue without end-to-end encryption", "Continuer sans chiffrement de bout en bout")], defaultId: 0, cancelId: 0,
      title: L("End-to-end encryption unavailable", "Chiffrement de bout en bout indisponible"),
      message: L(`${new URL(server).host} does not offer Noyau Connect end-to-end encryption.`, `${new URL(server).host} ne propose pas le chiffrement de bout en bout de Noyau Connect.`),
      detail: L("This instance is probably too old: update Noyau on the machine. Without this encryption, Noyau Connect could technically read the traffic. This choice is kept for this server until encryption works again.", "Cette instance est sans doute trop ancienne : mets Noyau à jour sur la machine. Sans ce chiffrement, Noyau Connect peut techniquement lire le trafic. Ce choix est retenu pour ce serveur jusqu'à ce que le chiffrement fonctionne de nouveau."),
    });
    if (response !== 1) { lastError = L("Connection cancelled: end-to-end encryption unavailable for this Noyau Connect server.", "Connexion annulée : chiffrement de bout en bout indisponible pour ce serveur Noyau Connect."); showConnect(); return; }
    e2e.allowPlain(server);
  }
  mainWindow.loadURL(server);
}

// --- Connection, certificates ----------------------------------------------

function fingerprintOf(certificate) {
  return certificate?.fingerprint || "";
}

function trustCertificates() {
  app.on("certificate-error", async (event, _contents, url, error, certificate, callback) => {
    const fingerprint = fingerprintOf(certificate);
    const decision = lib.certificateDecision({ url, fingerprint, pins: settings.pins });
    if (decision === "accept") { event.preventDefault(); callback(true); return; }
    if (decision === "mismatch") {
      callback(false);
      lastError = L(`The certificate of ${new URL(url).host} changed since your last connection. Connection refused: check the server, then remove it from the list to accept it again.`, `Le certificat de ${new URL(url).host} a changé depuis ta dernière connexion. Connexion refusée : vérifie le serveur, puis retire-le de la liste pour l'accepter à nouveau.`);
      return;
    }
    if (decision !== "ask") { callback(false); return; }
    event.preventDefault();
    const host = new URL(url).host;
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      buttons: [L("Trust", "Faire confiance"), L("Cancel", "Annuler")],
      defaultId: 1,
      cancelId: 1,
      title: L("Unknown certificate", "Certificat inconnu"),
      message: L(`${host} presents a certificate the system does not recognize (${error}).`, `${host} présente un certificat que le système ne reconnaît pas (${error}).`),
      detail: L(`Fingerprint: ${fingerprint}\n\nThis is normal for a self-hosted Noyau. Compare this fingerprint with the one in Settings → Devices on the server. It will be remembered: if it changes, the app will refuse to connect.`, `Empreinte : ${fingerprint}\n\nC'est normal pour un Noyau auto-hébergé. Compare cette empreinte avec celle de Réglages → Appareils sur le serveur. Elle sera retenue : si elle change, l'app refusera la connexion.`),
    });
    if (response === 0) { settings.pins = { ...settings.pins, [host]: fingerprint }; saveSettings(); callback(true); } else callback(false);
  });
}

function guardPermissions() {
  const allowed = (contents, permission, frameUrl) => lib.permissionAllowed({ server: settings.server, permission, topUrl: contents?.getURL() || frameUrl, frameUrl });
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(allowed(contents, permission, details?.requestingUrl || "")));
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => allowed(contents, permission, details?.requestingUrl || requestingOrigin));
}

// --- Bridge with the page --------------------------------------------------

function fromServer(event) {
  const url = event.senderFrame?.url || "";
  return Boolean(settings.server) && lib.sameOrigin(settings.server, url);
}
function fromConnectPage(event) {
  return event.sender === mainWindow?.webContents && event.senderFrame === mainWindow.webContents.mainFrame && lib.isConnectPage(event.senderFrame.url, CONNECT_PAGE);
}

function navigate(detail) {
  showWindow();
  mainWindow.webContents.send("noyau:navigate", detail);
}

async function confirmLinkedServer(server) {
  showWindow();
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "warning", buttons: [L("Cancel", "Annuler"), L("Connect", "Se connecter")], defaultId: 0, cancelId: 0,
    title: L("Switch server", "Changer de serveur"), message: L("An external link asks to switch server.", "Un lien externe demande à changer de serveur."),
    detail: L(`Connect to ${server}? Only confirm if you recognize this address.`, `Veux-tu te connecter à ${server} ? Ne confirme que si tu reconnais cette adresse.`),
  });
  if (response === 1) openServer(server);
}

function handleLink(link) {
  const target = lib.parseDeepLink(link);
  if (!target) return;
  if (!app.isReady()) { pendingLink = link; return; }
  if (target.server) { void confirmLinkedServer(target.server); return; }
  navigate(target);
}

function registerIpc() {
  ipcMain.handle("noyau:notify", (event, payload = {}) => {
    if (!fromServer(event) || !Notification.isSupported()) return false;
    if (mainWindow?.isFocused()) return false;
    const notification = new Notification({ title: String(payload.title || "Noyau").slice(0, 120), body: String(payload.body || "").slice(0, 400), icon: ICON, silent: payload.silent === true });
    notification.on("click", () => navigate(payload.session ? { session: String(payload.session) } : { view: "dashboard" }));
    notification.show();
    if (process.platform === "win32" && payload.urgent) mainWindow?.flashFrame(true);
    return true;
  });
  ipcMain.handle("noyau:badge", (event, count) => {
    if (!fromServer(event)) return false;
    const value = Math.max(0, Math.min(999, Number(count) || 0));
    app.setBadgeCount(value);
    tray?.setToolTip(value ? L(`Noyau · ${value} to handle`, `Noyau · ${value} à traiter`) : "Noyau");
    return true;
  });
  ipcMain.handle("noyau:change-server", (event) => { if (fromServer(event)) showConnect(); return true; });
  ipcMain.on("noyau:e2e-state", (event) => { event.returnValue = fromServer(event) ? e2e.state() : { active: false, origin: "", fingerprint: "" }; });
  ipcMain.on("noyau:e2e-socket", (event, message) => {
    if (!fromServer(event)) return;
    const sender = event.sender;
    e2e.socket(message, (detail) => { if (!sender.isDestroyed()) sender.send("noyau:e2e-socket-event", detail); });
  });

  ipcMain.handle("noyau:connect-state", async (event) => {
    if (!fromConnectPage(event)) return null;
    return { server: settings.server, recent: settings.recent, error: lastError, localNetworkBlocked, version: app.getVersion(), platform: process.platform, local: await local.localOptions() };
  });
  ipcMain.handle("noyau:local-network-settings", (event) => {
    if (!fromConnectPage(event) || process.platform !== "darwin") return false;
    shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork");
    return true;
  });
  ipcMain.handle("noyau:discover", async (event) => (fromConnectPage(event) ? lib.discover() : null));
  ipcMain.handle("noyau:connect", async (event, input) => {
    if (!fromConnectPage(event)) return { ok: false };
    const server = lib.normalizeServer(input);
    if (!server) return { ok: false, error: L("Invalid address: http(s)://host:port.", "Adresse invalide : http(s)://hôte:port.") };
    openServer(server);
    return { ok: true, server };
  });
  ipcMain.handle("noyau:forget", (event, input) => {
    if (!fromConnectPage(event)) return false;
    const server = lib.normalizeServer(input);
    settings.recent = settings.recent.filter((item) => item !== server);
    if (server) { const { [new URL(server).host]: _gone, ...pins } = settings.pins; settings.pins = pins; e2e.forget(server); }
    if (settings.server === server) settings.server = null;
    saveSettings();
    return true;
  });
  ipcMain.handle("noyau:start-local", async (event) => {
    if (!fromConnectPage(event)) return { ok: false };
    const options = await local.localOptions();
    if (options.kind === "install") { shell.openExternal("https://getnoyau.com/docs/install/"); return { ok: true }; }
    try {
      local.startLocal({ port: lib.DEFAULT_PORT, logFile: path.join(app.getPath("userData"), "noyau-start.log") });
    } catch (error) { return { ok: false, error: error.message }; }
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const found = await lib.discover();
      if (found) { openServer(found); return { ok: true, server: found }; }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return { ok: false, error: L(`Noyau is not answering on port ${lib.DEFAULT_PORT} yet. Log: ${path.join(app.getPath("userData"), "noyau-start.log")}`, `Noyau ne répond pas encore sur le port ${lib.DEFAULT_PORT}. Journal : ${path.join(app.getPath("userData"), "noyau-start.log")}`) };
  });
}

// --- Menus, tray, shortcut -----------------------------------------

function buildMenu() {
  const mac = process.platform === "darwin";
  const template = [
    ...(mac ? [{ role: "appMenu", label: "Noyau" }] : []),
    {
      label: "Noyau",
      submenu: [
        { label: L("Switch server…", "Changer de serveur…"), accelerator: "CmdOrCtrl+Shift+S", click: showConnect },
        { label: L("Open in browser", "Ouvrir dans le navigateur"), enabled: Boolean(settings.server), click: () => settings.server && shell.openExternal(settings.server) },
        { type: "separator" },
        { label: L("Launch at login", "Lancer à l'ouverture de session"), type: "checkbox", checked: app.getLoginItemSettings().openAtLogin, click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true }) },
        ...(mac ? [] : [{ label: L("Close to system tray", "Fermer dans la barre système"), type: "checkbox", checked: settings.closeToTray, click: (item) => { settings.closeToTray = item.checked; saveSettings(); } }]),
        { label: L("Global shortcut (Ctrl/Cmd+Alt+N)", "Raccourci global (Ctrl/Cmd+Alt+N)"), type: "checkbox", checked: settings.shortcut, click: (item) => { settings.shortcut = item.checked; saveSettings(); registerShortcut(); } },
        ...(mac ? [] : [{ type: "separator" }, { label: L("Quit", "Quitter"), accelerator: "Ctrl+Q", click: quit }]),
      ],
    },
    { role: "editMenu", label: L("Edit", "Édition") },
    {
      label: L("View", "Affichage"),
      submenu: [
        { role: "reload", label: L("Reload", "Recharger") },
        { role: "forceReload", label: L("Force reload", "Forcer le rechargement") },
        { role: "toggleDevTools", label: L("Developer tools", "Outils de développement") },
        { type: "separator" },
        { role: "resetZoom", label: L("Actual size", "Taille réelle") },
        { role: "zoomIn", label: L("Zoom in", "Zoom avant") },
        { role: "zoomOut", label: L("Zoom out", "Zoom arrière") },
        { type: "separator" },
        { role: "togglefullscreen", label: L("Full screen", "Plein écran") },
      ],
    },
    { role: "windowMenu", label: L("Window", "Fenêtre") },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function buildTray() {
  if (process.platform === "darwin") return; // the Dock plays this role
  const image = nativeImage.createFromPath(path.join(__dirname, "build", "tray.png"));
  tray = new Tray(image.isEmpty() ? nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }) : image);
  tray.setToolTip("Noyau");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: L("Open Noyau", "Ouvrir Noyau"), click: showWindow },
    { label: L("Switch server…", "Changer de serveur…"), click: () => { showWindow(); showConnect(); } },
    { type: "separator" },
    { label: L("Quit", "Quitter"), click: quit },
  ]));
  tray.on("click", () => (mainWindow?.isVisible() && mainWindow.isFocused() ? mainWindow.hide() : showWindow()));
}

function registerShortcut() {
  globalShortcut.unregisterAll();
  if (!settings.shortcut) return;
  globalShortcut.register("CommandOrControl+Alt+N", () => (mainWindow?.isVisible() && mainWindow.isFocused() ? mainWindow.hide() : showWindow()));
}

function quit() {
  quitting = true;
  app.quit();
}

function debounce(fn, delay) {
  let timer = null;
  return () => { clearTimeout(timer); timer = setTimeout(fn, delay); };
}

// --- Startup -------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  // The portable exe runs from a temp folder deleted on exit: point noyau:// at the portable file itself.
  else if (process.env.PORTABLE_EXECUTABLE_FILE) app.setAsDefaultProtocolClient(PROTOCOL, process.env.PORTABLE_EXECUTABLE_FILE);
  else app.setAsDefaultProtocolClient(PROTOCOL);
  app.setAppUserModelId("com.noyau.desktop");

  app.on("second-instance", (_event, argv) => {
    const link = argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
    if (link) handleLink(link); else showWindow();
  });
  app.on("open-url", (event, link) => { event.preventDefault(); handleLink(link); });
  app.on("before-quit", () => { quitting = true; });
  app.on("activate", showWindow);
  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => { if (process.platform !== "darwin" && !tray) app.quit(); });

  app.on("web-contents-created", (_event, contents) => guardNavigation(contents));

  app.whenReady().then(async () => {
    loadSettings();
    e2e = createDesktopE2e({
      protocol, net, settings: () => settings, save: saveSettings, cookieFile: path.join(app.getPath("userData"), "noyau-home-cookies.json"),
      onState: (state) => {
        if (state.status !== "error" || !["key-mismatch", "bad-signature"].includes(state.code) || !settings.server || !lib.sameOrigin(settings.server, state.origin)) return;
        e2e.deactivate();
        lastError = L(`The key of ${new URL(state.origin).host} changed during the session: connection closed. Compare the fingerprint in Administration › Noyau Connect on the machine.`, `La clé de ${new URL(state.origin).host} a changé pendant la session : connexion coupée. Compare l'empreinte dans Administration › Noyau Connect sur la machine.`);
        showConnect();
      },
    });
    trustCertificates();
    guardPermissions();
    registerIpc();
    buildMenu();
    buildTray();
    registerShortcut();
    createWindow();
    const startLink = pendingLink || process.argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
    const linkTarget = startLink ? lib.parseDeepLink(startLink) : null;
    const server = settings.server || (await lib.discover());
    if (server) openServer(server); else showConnect();
    if (linkTarget?.server) void confirmLinkedServer(linkTarget.server);
    if (linkTarget && !linkTarget.server) mainWindow.webContents.once("did-finish-load", () => setTimeout(() => navigate(linkTarget), 1500));
  });
}
