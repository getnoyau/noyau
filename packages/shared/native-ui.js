// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Live interface of the native apps: the server publishes the files of its current web build (ui-manifest.json), the
// app downloads them over its authenticated API channel, checks every sha256 and loads them instead of its bundled UI.
// Only HTML/JS/CSS and static assets travel this way (App Store 2.5.2 / 3.3.1(B)): native code changes need a store update.

// Native code level of the app binary (plugins Swift/Kotlin). The UI below states the level it needs: raise
// NATIVE_UI_API_REQUIRED when the UI starts calling a native method that older binaries lack, and raise NATIVE_UI_API
// in NoyauLiveUiPlugin (iOS and Android) together with the new native code.
// 2: NoyauLiveUi checks the server's signature before loading a downloaded UI (pin, reset).
// 3: info().framesIsolated, true when a frame cannot reach native code (agent HTML previews).
export const NATIVE_UI_API = 3;
export const NATIVE_UI_API_REQUIRED = 1;
// Oldest server interface an app takes in place of its own: an earlier one would cut it off from that computer.
// Android: the first with the app's own socket, without which a computer paired by its key refuses the live link.
export const OLDEST_SERVER_UI = { android: "0.398.0" };
export const UI_MANIFEST_FILE = "ui-manifest.json";
export const UI_SNAPSHOTS = "NoCloud/ionic_built_snapshots";
// Watchdog of the native side: a new UI that has not called ready() by then is replaced by the previous one.
export const UI_READY_TIMEOUT_MS = 20_000;

const MAX_FILES = 5000;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const HEX64 = /^[a-f0-9]{64}$/;
const SEGMENT = /^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/;

export function validUiPath(value) {
  const text = String(value ?? "");
  if (!text || text.length > 240 || text.startsWith("/")) return false;
  return text.split("/").every((part) => SEGMENT.test(part) && part !== "." && part !== "..");
}

// Stable text of the file list: the manifest id is its sha256, so two builds with the same files share one folder.
export function canonicalUiFiles(files) {
  return [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((file) => `${file.path}\0${file.sha256}\0${file.size}\n`).join("");
}

// Signature of a UI by the server's own key (ECDSA P-256, SHA-256), over this exact text. The native side checks it
// with the key pinned by the bundled UI, then every file's sha256 and size, before the UI is loaded (NoyauLiveUi).
export const UI_SIGNATURE_FILE = ".noyau-ui-signature";
const UI_SIGNATURE_HEADER = "noyau-ui-signature-v1\n";
export function uiSignedPayload(files) { return UI_SIGNATURE_HEADER + canonicalUiFiles(files); }
// The file the native side reads in the UI folder: the DER signature in hex, a newline, then the signed text.
export function uiSignatureFile(manifest) { return `${manifest.signature}\n${uiSignedPayload(manifest.files)}`; }
const SIGNATURE_HEX = /^[a-f0-9]{16,200}$/;
const PUBLIC_KEY = /^[A-Za-z0-9+/]{40,200}={0,2}$/;

export function uiSnapshotName(id) { return `ui-${String(id).slice(0, 32)}`; }

// Throws on anything a server should never send; returns the manifest otherwise. The id is checked by the caller,
// which owns the sha256 function (node:crypto on the server, WebCrypto in the app).
export function validateUiManifest(manifest) {
  const fail = (reason) => { throw new Error(`Invalid UI manifest: ${reason}.`); };
  if (!manifest || typeof manifest !== "object") fail("format");
  if (manifest.schema !== 1) fail("schema");
  if (!HEX64.test(String(manifest.id || ""))) fail("id");
  if (!Number.isInteger(manifest.minNativeApi) || manifest.minNativeApi < 1) fail("native level");
  if (typeof manifest.version !== "string" || manifest.version.length > 40) fail("version");
  if (manifest.entry != null && (typeof manifest.entry !== "string" || !validUiPath(manifest.entry.replace(/^\//, "")))) fail("entry");
  if (!Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > MAX_FILES) fail("file list");
  const seen = new Set(); let total = 0;
  for (const file of manifest.files) {
    if (!file || !validUiPath(file.path) || seen.has(file.path)) fail(`path ${String(file?.path).slice(0, 80)}`);
    if (!HEX64.test(String(file.sha256 || ""))) fail(`hash of ${file.path}`);
    if (!Number.isInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) fail(`size of ${file.path}`);
    seen.add(file.path); total += file.size;
  }
  if (total > MAX_TOTAL_BYTES) fail("total size");
  if (!seen.has("index.html")) fail("missing index.html");
  if (manifest.entry && !seen.has(manifest.entry.replace(/^\//, ""))) fail("missing entry");
  // Unsigned is allowed here (a server older than signatures): NoyauLiveUi then refuses to load it.
  if (manifest.signature != null && !SIGNATURE_HEX.test(String(manifest.signature))) fail("signature");
  if (manifest.publicKey != null && !PUBLIC_KEY.test(String(manifest.publicKey))) fail("public key");
  return manifest;
}

// What the app does with the server's manifest.
// "current": this UI already runs; "needs-app": the binary is too old for it; "failed": it did not start here before;
// "apply": ready on disk, switch when the update rules allow; "prepare": download it first.
export function liveUiAction({ manifest, runningEntry, nativeApi, failed = [], prepared = "" }) {
  if (!manifest) return "none";
  if (manifest.entry && runningEntry && manifest.entry === runningEntry) return "current";
  if (!Number.isInteger(nativeApi) || nativeApi < manifest.minNativeApi) return "needs-app";
  const name = uiSnapshotName(manifest.id);
  if (failed.includes(name)) return "failed";
  return prepared === name ? "apply" : "prepare";
}
