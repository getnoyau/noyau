// SPDX-License-Identifier: AGPL-3.0-only
// Fetch the authenticated artifact inside the native app: Safari does not share
// the app's cookies or its private CA trust. The OS share sheet saves/transfers it.
import { tr } from "./i18n.js";

export async function saveAndShareRelease({ url, filename, fetcher, writeFile, statFile, share, install }) {
  if (!/^noyau-[a-zA-Z0-9._-]+\.(apk|ipa)$/.test(filename)) throw new Error(tr("native.invalidAppFileName"));
  const response = await fetcher(url, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error(tr("native.downloadFailed", response.status));
  const limit = 120 * 1024 * 1024; const length = Number(response.headers.get("content-length") || 0);
  if (length > limit) throw new Error(tr("native.appFileTooLarge"));
  const bytes = new Uint8Array(await response.arrayBuffer()); if (!bytes.length || bytes.length > limit) throw new Error(tr("native.appFileEmptyTooLarge"));
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) throw new Error(tr("native.downloadedAppNotArchive"));
  let binary = ""; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const target = `releases/${filename}`; let file;
  try { file = await writeFile({ path: target, data: btoa(binary), recursive: true }); }
  catch (error) { throw new Error(tr("native.localSaveFailed", error.message)); }
  if (!file?.uri) throw new Error(tr("native.localSaveReturnedFileAddress"));
  if (statFile) {
    let stat; try { stat = await statFile({ path: target }); } catch (error) { throw new Error(tr("native.localFileCheckFailed", error.message)); }
    if (Number(stat.size) !== bytes.length) throw new Error(tr("native.incompleteLocalFileTryDownload"));
  }
  if (install) return install({ path: target });
  try { await share({ title: filename, files: [file.uri], dialogTitle: tr("native.saveShareApp") }); }
  catch (error) { throw new Error(tr("native.shareFailed", error.message)); }
}
