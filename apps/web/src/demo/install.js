// SPDX-License-Identifier: AGPL-3.0-only
// Imported first by main.jsx. The demo (data, router, playbooks) is a separate chunk that only demo visitors download;
// until it is in place, /api requests wait instead of reaching the real server.
import { demoRequested } from "./demo-flags.js";

export let demoReady = Promise.resolve(false);

if (typeof window !== "undefined" && demoRequested()) {
  const realFetch = window.fetch;
  const pending = import("./demo-mode.js");
  window.fetch = (...args) => pending.then(() => window.fetch(...args), () => realFetch(...args));
  demoReady = pending.then((module) => {
    window.fetch = realFetch;
    return module.installDemoMode();
  }).catch((error) => {
    window.fetch = realFetch;
    console.error(error);
    return false;
  });
}
