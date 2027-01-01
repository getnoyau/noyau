// SPDX-License-Identifier: AGPL-3.0-only
// Live interface of the store app (packages/shared/native-ui.js): instead of the UI frozen in the binary, the app runs the web
// build of the Noyau it is paired with. Files come from /api/mobile/ui over the API's own channel (pinned TLS or the
// Noyau Connect end-to-end tunnel), every sha256 is checked here, and NoyauLiveUi rolls back a UI that does not start.
import { Capacitor, WebView, registerPlugin } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { compareVersions } from "../../../packages/shared/plugin-manifest.js";
import { OLDEST_SERVER_UI, UI_READY_TIMEOUT_MS, UI_SIGNATURE_FILE, UI_SNAPSHOTS, canonicalUiFiles, liveUiAction, uiSignatureFile, uiSnapshotName, validateUiManifest } from "../../../packages/shared/native-ui.js";
import { cleanProfile, sameProfile, storeProfile } from "./native-profile.js";

const RETURN_KEY = "noyau:live-ui-return";
const RETURN_TTL_MS = 2 * 60_000;
const APP_VERSION_KEY = "noyau:native-app-version";
const MARKER = ".noyau-ui";
const PARALLEL = 4;

export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

export function toBase64(bytes) {
  const view = new Uint8Array(bytes); let text = "";
  for (let index = 0; index < view.length; index += 0x8000) text += String.fromCharCode(...view.subarray(index, index + 0x8000));
  return globalThis.btoa(text);
}

// The screen open before the switch (setServerBasePath always opens "/"): kept two minutes, read once.
export function saveLiveUiReturn(search, storage = globalThis.localStorage, now = Date.now()) {
  const current = new URLSearchParams(search); const keep = new URLSearchParams();
  for (const key of ["view", "session", "profile", "touch"]) if (current.get(key)) keep.set(key, current.get(key));
  try { storage.setItem(RETURN_KEY, JSON.stringify({ search: keep.toString(), at: now })); } catch { /* no return */ }
}
export function takeLiveUiReturn(storage = globalThis.localStorage, now = Date.now()) {
  try {
    const saved = JSON.parse(storage.getItem(RETURN_KEY) || "null");
    storage.removeItem(RETURN_KEY);
    return saved && now - saved.at < RETURN_TTL_MS && typeof saved.search === "string" ? saved.search : "";
  } catch { return ""; }
}

// Version of the installed binary: the bundled UI is the binary's own build; a downloaded UI asks NoyauLiveUi.
export function nativeAppVersion({ bundledBuild, buildVersion, storage = globalThis.localStorage }) {
  if (bundledBuild) return buildVersion;
  try { return storage.getItem(APP_VERSION_KEY) || buildVersion; } catch { return buildVersion; }
}

export function createLiveUi({ plugin, webView, fs, directory, fetchImpl, localFetch, sha256 = sha256Hex, storage = globalThis.localStorage, runningProfile = null, reload = () => {}, oldestServerUi = "" }) {
  let infoPromise = null;
  let preparing = null;
  const folder = (name) => `${UI_SNAPSHOTS}/${name}`;

  async function info() {
    infoPromise ||= Promise.resolve().then(() => plugin.info()).catch(() => null);
    const value = await infoPromise;
    // No plugin (binary older than live interfaces) or an instance app, which loads the server's UI directly.
    return value && Number.isInteger(value.api) && !value.instance ? value : null;
  }

  async function remove(path) {
    try { await fs.rmdir({ path, directory, recursive: true }); } catch { /* already gone */ }
  }
  async function preparedId(name) {
    try { return String((await fs.readFile({ path: `${folder(name)}/${MARKER}`, directory, encoding: "utf8" })).data || "").trim(); } catch { return ""; }
  }

  async function fetchManifest() {
    const response = await fetchImpl("/api/mobile/ui/manifest", { cache: "no-store" });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Interface manifest unavailable (${response.status}).`);
    const manifest = validateUiManifest(await response.json());
    if (await sha256(new TextEncoder().encode(canonicalUiFiles(manifest.files))) !== manifest.id) throw new Error("Inconsistent interface manifest.");
    return manifest;
  }

  // A file already in the running UI is copied from it rather than downloaded again, once its sha256 matches.
  async function fileBytes(file) {
    const local = await localFetch(file.path).catch(() => null);
    if (local && local.byteLength === file.size && await sha256(local) === file.sha256) return local;
    const response = await fetchImpl(`/api/mobile/ui/file?path=${encodeURIComponent(file.path)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Interface file ${file.path} unavailable (${response.status}).`);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== file.size || await sha256(bytes) !== file.sha256) throw new Error(`Hash rejected for ${file.path}.`);
    return bytes;
  }

  async function writeSignature(path, manifest) {
    if (manifest.signature) await fs.writeFile({ path: `${path}/${UI_SIGNATURE_FILE}`, directory, data: toBase64(new TextEncoder().encode(uiSignatureFile(manifest))) });
  }

  async function download(manifest) {
    const name = uiSnapshotName(manifest.id);
    if (await preparedId(name) === manifest.id) return name;
    const partial = `${folder(name)}.partial`;
    await remove(partial);
    await fs.mkdir({ path: partial, directory, recursive: true });
    const queue = [...manifest.files];
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const bytes = await fileBytes(file);
        await fs.writeFile({ path: `${partial}/${file.path}`, directory, data: toBase64(bytes), recursive: true });
      }
    };
    try {
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      // Read by NoyauLiveUi before every load: without a valid signature by the pinned key, the UI never opens.
      await writeSignature(partial, manifest);
      await fs.writeFile({ path: `${partial}/${MARKER}`, directory, data: manifest.id, encoding: "utf8" });
      await remove(folder(name));
      await fs.rename({ from: partial, to: folder(name), directory, toDirectory: directory });
    } catch (error) {
      await remove(partial);
      throw error;
    }
    return name;
  }

  // Only the running UI and the one waiting to be applied stay on disk.
  async function collect(keep) {
    let entries = [];
    try { entries = (await fs.readdir({ path: UI_SNAPSHOTS, directory })).files || []; } catch { return; }
    for (const entry of entries) {
      const name = typeof entry === "string" ? entry : entry.name;
      if (name && !keep.includes(name)) await remove(folder(name));
    }
  }

  return {
    info,

    // At every start, once the page is up. A downloaded UI that gets here has started: it becomes the one the app
    // opens next time, and the watchdog stops. Returns the screen to reopen after a switch.
    async boot() {
      const current = await info();
      if (!current) return { active: false, search: "" };
      try { if (current.appVersion) storage.setItem(APP_VERSION_KEY, current.appVersion); } catch { /* optional */ }
      const native = cleanProfile(current.profile);
      if (native && "store" in (current.profile || {})) {
        storeProfile(native, storage);
        // A downloaded UI guessed its profile from storage: start again with the binary's one, once.
        if (!current.bundled && runningProfile && !sameProfile(runningProfile, native) && !globalThis.sessionStorage?.getItem("noyau:live-ui-profile-reload")) {
          globalThis.sessionStorage?.setItem("noyau:live-ui-profile-reload", "1");
          reload();
          return { active: true, search: "" };
        }
      }
      const running = current.bundled ? "" : current.path.split("/").pop();
      if (!current.bundled) {
        await webView.persistServerBasePath();
        await plugin.ready();
      }
      const prepared = storage.getItem("noyau:live-ui-prepared") || "";
      const waiting = (current.failed || []).includes(prepared) ? "" : prepared;
      await collect([running, waiting].filter(Boolean));
      return { active: true, bundled: current.bundled, running, search: current.bundled ? "" : takeLiveUiReturn(storage) };
    },

    // One check of the update loop. serverEntry comes from version.json: the manifest is only fetched when it changed.
    // { state: "none" | "current" | "needs-app" | "failed" | "ready", version, apply }
    async check({ serverEntry, runningEntry }) {
      const current = await info();
      if (!current) return { state: "none" };
      if (serverEntry && runningEntry && serverEntry === runningEntry) return { state: "current" };
      const manifest = await fetchManifest();
      if (!manifest) return { state: "none" };
      // A server too old for this app: the bundled UI stays, and one already downloaded from elsewhere is left.
      if (oldestServerUi && compareVersions(manifest.version, oldestServerUi) < 0) {
        return current.bundled ? { state: "current" } : { state: "ready", version: manifest.version, apply: async () => { await plugin.reset(); } };
      }
      if (current.api >= 2) {
        // A binary that checks signatures loads nothing unsigned: an older server keeps the bundled UI.
        if (!manifest.signature || !manifest.publicKey) return { state: "none" };
        if (manifest.publicKey !== (current.publicKey || "")) {
          // Only the bundled UI may pin a key (NoyauLiveUi refuses it elsewhere). A downloaded UI paired with
          // another server goes back to the bundled one, which pins the new key and downloads that server's UI.
          if (!current.bundled) return { state: "ready", version: manifest.version, apply: async () => { await plugin.reset(); } };
          await plugin.pin({ publicKey: manifest.publicKey });
          infoPromise = null;
        }
      }
      const name = uiSnapshotName(manifest.id);
      const prepared = await preparedId(name) === manifest.id ? name : "";
      const action = liveUiAction({ manifest, runningEntry, nativeApi: current.api, failed: current.failed || [], prepared });
      if (action === "current" || action === "failed" || action === "none") return { state: action, version: manifest.version };
      if (action === "needs-app") return { state: "needs-app", version: manifest.version, minNativeApi: manifest.minNativeApi };
      if (action === "prepare") {
        preparing ||= download(manifest).finally(() => { preparing = null; });
        await preparing;
      }
      // A UI prepared earlier carries the signature of that time: the server may have been re-keyed since.
      else await writeSignature(folder(name), manifest);
      storage.setItem("noyau:live-ui-prepared", name);
      return {
        state: "ready",
        version: manifest.version,
        apply: async (search = "") => {
          const path = `${current.root}/${name}`;
          saveLiveUiReturn(search, storage);
          await plugin.arm({ path, timeoutMs: UI_READY_TIMEOUT_MS });
          await webView.setServerBasePath({ path });
        },
      };
    },
  };
}

// The app's instance: WebView is Capacitor's own plugin, files go to Library (iOS) or files/ (Android), where
// Capacitor restores a persisted base path from. fetchImpl carries the API session (main.jsx).
let nativeInstance = null;
export function nativeLiveUi({ fetchImpl, runningProfile }) {
  if (!Capacitor.isNativePlatform()) return null;
  nativeInstance ||= createLiveUi({
    plugin: registerPlugin("NoyauLiveUi"),
    webView: WebView,
    fs: Filesystem,
    directory: Capacitor.getPlatform() === "ios" ? Directory.Library : Directory.Data,
    fetchImpl,
    // Same-origin static path: served by the app's local server from the running UI, never sent to the server.
    localFetch: async (path) => { const response = await fetch(`/${path}`, { cache: "no-store" }); return response.ok ? response.arrayBuffer() : null; },
    runningProfile,
    reload: () => location.replace("/"),
    oldestServerUi: OLDEST_SERVER_UI[Capacitor.getPlatform()] || "",
  });
  return nativeInstance;
}
