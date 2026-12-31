// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";
import { COMMAND_LANGUAGE, dictationLanguages } from "../dictation-language.js";
import { api } from "./api.js";
import { onPhone, voiceCapture, voiceClient } from "./voice-capture.js";

// Every voice request names this tab: the server gives the dictation to it alone, not to the person's other devices.
export function voiceRequest(action, body = {}) {
  return api(`/api/voice/${action}`, { method: "POST", body: JSON.stringify({ ...body, client: voiceClient }) });
}

export const readVoice = () => api(`/api/voice?client=${voiceClient}`);
export const startVoice = () => voiceRequest("start", { language: COMMAND_LANGUAGE });

// Dictates to an agent with this device's microphone. With hostFallback, a computer's browser falls back to Noyau's own microphone.
// Returns { state, micError }; throws when no microphone can listen.
export async function startDictation(sessionId, { hostFallback = false } = {}) {
  let micError = null;
  const wasActive = voiceCapture.active;
  voiceCapture.dictateTo(sessionId);
  try {
    if (!wasActive) await voiceCapture.start().catch((error) => { if (!hostFallback || onPhone()) throw error; micError = error; });
    const state = await voiceRequest("dictation", { sessionId, enabled: true, language: dictationLanguages(), microphone: micError ? "host" : "browser" });
    // Another window took the voice while this one was starting: it is simply off here.
    if (state.moved || (!micError && !voiceCapture.on)) { voiceCapture.stop(); return { state: { ...state, enabled: false, listening: false, dictation: null }, micError: null }; }
    if (!state.listening) throw new Error(tr(state.error || micError?.message || "common.microphoneUnavailable"));
    return { state, micError };
  } catch (error) {
    voiceCapture.stop();
    throw error;
  }
}

// The microphone goes off at once, the link stays open until the server has written the last words.
export async function stopVoice() {
  voiceCapture.mute();
  try {
    return await voiceRequest("stop");
  } finally {
    voiceCapture.stop();
  }
}
