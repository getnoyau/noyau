// SPDX-License-Identifier: AGPL-3.0-only
// Shared start of the agent CLIs (scripts/noyau-*.mjs): import it first.
// The local Noyau server uses a self-signed certificate, so TLS verification stays off for these scripts as before;
// only Node's warning about it is dropped, since agents read it on every call.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const emitWarning = process.emitWarning;
process.emitWarning = function quietLocalTls(warning, ...rest) {
  if (String(warning?.message ?? warning).includes("NODE_TLS_REJECT_UNAUTHORIZED")) return;
  return emitWarning.call(this, warning, ...rest);
};

// --json: one compact line instead of indented JSON. Taken out of argv so no script reads it as a positional argument.
const jsonAt = process.argv.indexOf("--json", 1);
export const compactJson = jsonAt > 0;
if (compactJson) process.argv.splice(jsonAt, 1);

export function print(data) {
  process.stdout.write(`${typeof data === "string" ? data : JSON.stringify(data, null, compactJson ? 0 : 2)}\n`);
}
