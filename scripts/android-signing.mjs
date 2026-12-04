// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

// Same sources as apps/mobile/android/app/build.gradle: environment variables first, then apps/mobile/android/keystore.properties.
const FIELDS = [["NOYAU_ANDROID_KEYSTORE", "storeFile"], ["NOYAU_ANDROID_KEYSTORE_PASSWORD", "storePassword"], ["NOYAU_ANDROID_KEY_ALIAS", "keyAlias"], ["NOYAU_ANDROID_KEY_PASSWORD", "keyPassword"]];

export function parseProperties(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const match = line.match(/^([^=:\s]+)\s*[=:]\s*(.*)$/);
    if (match) out[match[1]] = match[2];
  }
  return out;
}

// Returns missing names, never values: the error message can be shown without leaking anything.
export async function missingAndroidSigning(root, env = process.env) {
  const props = parseProperties(await fs.readFile(path.join(root, "apps/mobile/android/keystore.properties"), "utf8").catch(() => ""));
  const missing = FIELDS.filter(([name, prop]) => !(env[name] || props[prop])).map(([name, prop]) => `${name} or ${prop}`);
  const store = env.NOYAU_ANDROID_KEYSTORE || props.storeFile;
  if (store) {
    // Gradle resolves a relative path from apps/mobile/android/ (rootProject).
    const file = path.resolve(root, "apps/mobile/android", store);
    if (!(await fs.stat(file).then((s) => s.isFile()).catch(() => false))) missing.push("keystore file not found");
  }
  return missing;
}
