// SPDX-License-Identifier: AGPL-3.0-only
import { transferError } from "./bitwarden-crypto.js";

// RFC 4180 rows: quoted fields may hold separators, quotes ("") and line breaks.
export function parseCsv(text) {
  const source = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === "\"" && source[index + 1] === "\"") { field += "\""; index += 1; }
      else if (char === "\"") quoted = false;
      else field += char;
    } else if (char === "\"" && field === "") quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw transferError("This CSV file is damaged (unclosed quote).");
  row.push(field);
  if (row.some((cell) => cell !== "")) rows.push(row);
  return rows;
}

const csvCell = (value) => {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
};
export const toCsv = (rows) => `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;

// Column names of Chrome, Edge, Firefox, Safari, Proton Pass, Bitwarden, KeePass(XC), 1Password, LastPass and Dashlane.
const COLUMNS = {
  name: ["name", "title", "account", "item name"],
  url: ["url", "login_uri", "web site", "website", "login url", "uri", "urls"],
  username: ["username", "login_username", "login name", "login", "user name", "user"],
  email: ["email", "e-mail"],
  password: ["password", "login_password"],
  totp: ["totp", "login_totp", "otpauth", "otp", "one-time password", "otp secret", "otpsecret"],
  notes: ["notes", "note", "comments", "extra", "comment"],
  folder: ["folder", "group", "grouping", "vault", "category"],
  fields: ["fields"],
};

function columnMap(header) {
  const names = header.map((cell) => cell.trim().toLowerCase());
  const map = {};
  for (const [key, aliases] of Object.entries(COLUMNS)) {
    const index = names.findIndex((name) => aliases.includes(name));
    if (index >= 0) map[key] = index;
  }
  return map;
}

export function csvColumnsKnown(header) {
  const map = columnMap(header);
  return map.password !== undefined && (map.url !== undefined || map.username !== undefined || map.name !== undefined);
}

// Bitwarden CSV "fields" column: one "name: value" per line.
const extraFields = (text) => String(text || "").split(/\r?\n/).map((line) => {
  const at = line.indexOf(": ");
  return at > 0 ? { name: line.slice(0, at), value: line.slice(at + 2) } : null;
}).filter(Boolean);

export function recordsFromCsv(text) {
  const [header, ...rows] = parseCsv(text);
  if (!header || !csvColumnsKnown(header)) throw transferError("Unrecognized CSV columns: export again from your password manager as CSV with a password column.");
  const map = columnMap(header);
  const cell = (row, key) => (map[key] === undefined ? "" : String(row[map[key]] ?? ""));
  return rows.map((row) => {
    const urls = cell(row, "url").split(/[\s,]+(?=[a-z][\w+.-]*:\/\/)/i).map((url) => url.trim()).filter(Boolean);
    return {
      name: cell(row, "name").trim(),
      folder: cell(row, "folder").trim(),
      username: cell(row, "username"),
      email: cell(row, "email"),
      password: cell(row, "password"),
      url: urls[0] || "",
      otherUrls: urls.slice(1),
      totp: cell(row, "totp"),
      recoveryCodes: "",
      notes: cell(row, "notes"),
      fields: extraFields(cell(row, "fields")),
      files: [],
    };
  }).filter((record) => record.password || record.username || record.url || record.notes);
}

// Plain CSV export in the Bitwarden layout, which Chrome, Firefox, Proton Pass and KeePassXC also read.
export function csvFromRecords(records) {
  const header = ["folder", "favorite", "type", "name", "notes", "fields", "reprompt", "login_uri", "login_username", "login_password", "login_totp"];
  return toCsv([header, ...records.map((record) => {
    const fields = [...(record.email ? [{ name: "email", value: record.email }] : []), ...(record.recoveryCodes ? [{ name: "recovery codes", value: record.recoveryCodes }] : []), ...record.fields];
    return [record.folder, "", "login", record.name, record.notes, fields.map((field) => `${field.name}: ${String(field.value).replace(/\r?\n/g, " ")}`).join("\n"), "0", record.url, record.username, record.password, record.totp];
  })]);
}
