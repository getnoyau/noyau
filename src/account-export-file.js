// SPDX-License-Identifier: AGPL-3.0-only
import { isNative, shareNativeProjectFile } from "./native-mobile.js";
import { saveBlob } from "./project-file-utils.js";

// Data export as a JSON file: system share sheet in the app (Files, AirDrop, e-mail), download in a browser.
export async function saveJsonExport(data, filename, { native = isNative, share = shareNativeProjectFile, save = saveBlob } = {}) {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
  return native ? share(blob, filename) : save(blob, filename);
}
export const exportFilename = (prefix, at = new Date()) => `${prefix}-${at.toISOString().slice(0, 10)}.json`;
