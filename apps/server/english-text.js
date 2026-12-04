// SPDX-License-Identifier: AGPL-3.0-only
// English text of a catalog key, for server-side output (agent prompts, logs) built by modules shared with the interface.
import EN from "../web/src/locales/en.json" with { type: "json" };

export { EN };
export function english(key, ...values) {
  const text = Object.hasOwn(EN, key) ? EN[key] : String(key);
  const named = values.length === 1 && values[0] && typeof values[0] === "object" ? values[0] : null;
  return text.replace(/\{(\w+)\}/g, (match, name) => {
    const value = named ? named[name] : values[name];
    return value === undefined || value === null ? match : String(value);
  });
}
