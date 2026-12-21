// SPDX-License-Identifier: AGPL-3.0-only
// Browser speech recognition, kept lossless: every final phrase once and in order, and the words still being heard
// (interim) are handed over as text when the recogniser ends or restarts instead of disappearing with it.
export function createSpeechMerger() {
  const finals = new Set();
  let interim = "";
  return {
    // One "result" event: its results list (grows while the recogniser is continuous) and the index of the first changed one.
    result(results, resultIndex = 0) {
      const said = [];
      let heard = "";
      for (let index = resultIndex; index < results.length; index += 1) {
        const text = String(results[index]?.[0]?.transcript || "").trim();
        if (!text) continue;
        if (results[index].isFinal) {
          // Some browsers send an old final again after a restart of the list: it is not new words.
          if (!finals.has(index)) { finals.add(index); said.push(text); }
        } else heard = heard ? `${heard} ${text}` : text;
      }
      interim = heard;
      return said;
    },
    // The recogniser ended with words not yet final: they are part of what was said.
    flush() {
      const text = interim;
      interim = "";
      finals.clear();
      return text ? [text] : [];
    },
    // A new recognition session starts its list from zero again.
    restart() { finals.clear(); interim = ""; },
    interim: () => interim,
  };
}
