// SPDX-License-Identifier: AGPL-3.0-only
// The voice assistant of a Noyau server: the loop, wired to the tools and data sources found in this folder.
import { VoiceAssistant } from "./loop.js";
import { loadGroups, loadSources } from "./registry.js";

export { ASSISTANT_TIMEOUT_MS } from "./loop.js";

// deps: the services the sources read (see README.md); complete: the model call.
export async function createVoiceAssistant({ complete, deps, now } = {}) {
  return new VoiceAssistant({ complete, groups: await loadGroups(), data: await loadSources(deps), deps, now });
}
