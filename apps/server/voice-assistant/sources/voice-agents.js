// SPDX-License-Identifier: AGPL-3.0-only
import { isVoiceStartedAgent } from "../../../../packages/shared/voice-delegate-brief.js";
import { isoDate } from "../_helpers.js";

// The agents the voice owner started by voice, with their creation time: the delegate tool counts today's against the daily limit.
export const source = {
  name: "voiceAgents",
  create: (deps) => async () => {
    const owner = deps.owner?.();
    if (!owner) return [];
    return Object.entries(deps.store.all())
      .filter(([id, session]) => isVoiceStartedAgent(session?.description) && deps.sessionVisible(owner, id))
      .map(([id, session]) => ({ id, createdAt: session.createdAt || null, day: session.createdAt ? isoDate(new Date(session.createdAt)) : null }));
  },
};
