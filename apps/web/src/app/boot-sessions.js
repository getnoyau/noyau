// SPDX-License-Identifier: AGPL-3.0-only
import { isNative } from "../native-mobile.js";
import { demoRequested } from "../demo/demo-flags.js";
import { activeProfileId, SIGNED_IN_KEY } from "./profile.js";
import { apiOnline } from "./api.js";

// A returning browser asks for the agent list while the app boots, instead of after the session check and a queue of smaller reads.
let bootSessions = null;
export function startBootSessions() {
  try {
    if (isNative || demoRequested() || localStorage.getItem(SIGNED_IN_KEY) !== "1") return;
  } catch { return; }
  bootSessions = { at: Date.now(), profile: activeProfileId(), promise: apiOnline("/api/sessions").catch(() => null) };
}
export function takeBootSessions() {
  const boot = bootSessions;
  bootSessions = null;
  return boot && Date.now() - boot.at < 15_000 && boot.profile === activeProfileId() ? boot.promise : null;
}
