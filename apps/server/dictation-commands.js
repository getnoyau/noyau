// SPDX-License-Identifier: AGPL-3.0-only
// Spoken commands understood during dictation, one table per recognition language.
// A command only counts as the last words of an utterance (Vosk closes one at each pause),
// and never right after a word that makes it part of the sentence ("je vais envoyer", "I will send").
//
// send:        phrases that send the current message instead of being written.
// blockBefore: words that, right before the phrase, make it part of the sentence.
// standalone:  the phrase must be the whole utterance (languages that put the verb last, like German).
// alone:       misheard spellings of the send word that count only as a whole utterance, i.e. said after a pause:
//              "en voie" is also a real phrase, so it is never taken at the end of a sentence.
export const DICTATION_COMMANDS = {
  fr: {
    send: ["envoie", "envoyer", "envoie le message", "envoyer le message", "envoie le", "envoie ca", "envoie maintenant"],
    alone: ["envoi", "envois", "en voie", "en voix", "en voies", "an voie", "envoyee", "envoye", "envoyez", "envoyes", "au revoir"],
    blockBefore: ["je", "j", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "me", "m", "te", "t", "se", "s", "le", "la", "les", "l", "lui", "leur", "en", "y", "ne", "n", "pas", "vais", "vas", "va", "allons", "allez", "vont", "dois", "doit", "devons", "devez", "doivent", "veux", "veut", "voulons", "voulez", "veulent", "peux", "peut", "pouvons", "pouvez", "peuvent", "faut", "pour", "de", "d", "a", "sans", "et", "ou", "qui", "que", "qu", "faire", "oublie", "oublier"],
  },
  en: {
    send: ["send", "send it", "send message", "send the message", "send now"],
    alone: ["sent", "sand", "send them"],
    blockBefore: ["to", "will", "ll", "going", "gonna", "can", "could", "should", "must", "would", "might", "may", "not", "don", "dont", "t", "i", "we", "you", "they", "he", "she", "it", "and", "or", "who", "that", "never"],
  },
  es: {
    send: ["envia", "enviar", "envialo", "envia el mensaje", "enviar el mensaje", "enviar mensaje", "envia ahora"],
    blockBefore: ["yo", "tu", "el", "ella", "nosotros", "vosotros", "ellos", "ellas", "me", "te", "se", "lo", "la", "le", "les", "no", "voy", "vas", "va", "vamos", "vais", "van", "a", "para", "de", "que", "quiero", "quieres", "quiere", "queremos", "puedo", "puedes", "puede", "podemos", "debo", "debes", "debe", "debemos", "hay", "sin", "y", "o"],
  },
  de: {
    send: ["senden", "absenden", "abschicken", "schick ab", "schicke ab", "nachricht senden", "jetzt senden"],
    blockBefore: [],
    standalone: true,
  },
};

// Lower case, no accents, apostrophes and punctuation as spaces: Vosk spells "envoie" and "l'envoie" both ways.
function normalizeSpoken(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9ß]+/g, " ").trim();
}

// { text, send }: text is what goes into the composer, without the command words.
// isMultilingual: the recogniser follows the language spoken, so the send words of every language count, the asked one first.
export function parseDictation(text, language = "fr", { isMultilingual = false } = {}) {
  const raw = String(text || "").trim();
  const own = DICTATION_COMMANDS[language] ? language : "fr";
  const languages = isMultilingual ? [own, ...Object.keys(DICTATION_COMMANDS).filter((id) => id !== own)] : [own];
  for (const id of languages) {
    const parsed = parseWith(DICTATION_COMMANDS[id], raw);
    if (parsed.send) return parsed;
  }
  return { text: raw, send: false };
}

function parseWith(table, raw) {
  const words = normalizeSpoken(raw).split(" ").filter(Boolean);
  const alone = new Set(table.alone || []);
  const phrases = [...table.send, ...alone].map((phrase) => phrase.split(" ")).sort((a, b) => b.length - a.length);
  for (const phrase of phrases) {
    if (words.length < phrase.length) continue;
    const tail = words.slice(words.length - phrase.length);
    if (tail.join(" ") !== phrase.join(" ")) continue;
    const before = words.slice(0, words.length - phrase.length);
    const rest = stripTrailingWords(raw, phrase.length);
    // A spelling that is also a real phrase counts alone: the whole utterance, or its own last sentence after a break
    // the recogniser punctuated ("Là je dis envoi. Au revoir."). Inside a sentence it stays text.
    if (before.length && alone.has(phrase.join(" ")) && !/[.!?…]$/.test(rest)) continue;
    // A punctuated sentence ended just before: what precedes cannot be part of the command.
    if (/[.!?…]$/.test(rest)) return { text: rest, send: true };
    if (table.standalone && before.length) return { text: raw, send: false };
    if (before.length && table.blockBefore.includes(before[before.length - 1])) return { text: raw, send: false };
    return { text: rest, send: true };
  }
  return { text: raw, send: false };
}

// Removes the last n spoken words from the original text, keeping its spelling and accents.
function stripTrailingWords(raw, count) {
  let rest = raw;
  for (let index = 0; index < count; index += 1) rest = rest.replace(/[\s'’-]*[^\s'’-]+[\s.,;:!?]*$/u, "");
  return rest.trim();
}
