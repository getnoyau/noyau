// SPDX-License-Identifier: AGPL-3.0-only
import { transferError } from "./bitwarden-crypto.js";
import { isBitwardenJson, recordsFromBitwarden } from "./bitwarden.js";
import { recordsFromCsv } from "./csv.js";
import { isKdbx, recordsFromKdbx, recordsFromKeepassXml } from "./keepass.js";
import { isZip, recordsFrom1pux } from "./onepassword.js";

export const FORMAT_LABELS = { bitwarden: "Bitwarden JSON", kdbx: "KeePass database", "keepass-xml": "KeePass XML", "1pux": "1Password", csv: "CSV" };

// The format is read from the bytes, not from the file name. Parse errors never echo file content.
export function detectFormat(bytes) {
  if (isKdbx(bytes)) return "kdbx";
  if (isZip(bytes)) return "1pux";
  const head = bytes.subarray(0, 512).toString("utf8").replace(/^﻿/, "").trimStart();
  if (head.startsWith("{")) return "json";
  if (head.startsWith("<")) return "keepass-xml";
  return "csv";
}

export async function readImport({ bytes, password = "", keyFile = null }) {
  const format = detectFormat(bytes);
  if (format === "kdbx") return { format, ...await recordsFromKdbx(bytes, password, keyFile) };
  if (format === "1pux") return { format, ...recordsFrom1pux(bytes) };
  const text = bytes.toString("utf8");
  if (format === "keepass-xml") {
    if (!/<KeePassFile[\s>]/.test(text)) throw transferError("Unrecognized XML: only KeePass 2 XML exports are supported.");
    return { format, ...await recordsFromKeepassXml(text) };
  }
  if (format === "json") {
    let json;
    try { json = JSON.parse(text); } catch { throw transferError("This JSON file is damaged."); }
    if (!isBitwardenJson(json)) throw transferError("Unrecognized JSON export: Bitwarden JSON is supported; for other managers export as CSV.");
    return { format: "bitwarden", ...await recordsFromBitwarden(json, password) };
  }
  return { format, records: recordsFromCsv(text), skipped: 0 };
}
