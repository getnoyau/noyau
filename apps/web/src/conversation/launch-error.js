// SPDX-License-Identifier: AGPL-3.0-only
// What went wrong, without the engine's advice to run a command ("Reinstall Codex: npm install …"): the Repair button does that.
export const launchErrorReason = (message) => String(message || "").replace(/^Error:\s*/, "").replace(/[\s.:;]*\b(?:re)?install [^:]*:\s*(?:npm|pnpm|bun|vp) .*$/i, "").trim();
