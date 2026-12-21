// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { DICTATION_COMMANDS, parseDictation } from "./dictation-commands.js";

const sends = (text, language) => parseDictation(text, language);

test("every UI language has a send command table", () => {
  for (const language of ["fr", "en", "es", "de"]) assert.ok(DICTATION_COMMANDS[language]?.send.length, language);
});

test("fr: a trailing send word sends and is not written", () => {
  assert.deepEqual(sends("corrige le test du panier envoie", "fr"), { text: "corrige le test du panier", send: true });
  assert.deepEqual(sends("relance la compilation envoie le message", "fr"), { text: "relance la compilation", send: true });
  assert.deepEqual(sends("Envoie", "fr"), { text: "", send: true });
  assert.deepEqual(sends("envoyer", "fr"), { text: "", send: true });
  assert.deepEqual(sends("c'est bon envoie-le", "fr"), { text: "c'est bon", send: true });
});

test("fr: the word inside a sentence is written as is", () => {
  for (const text of ["je vais envoyer un mail à Paul", "envoie un mail à Paul", "je vais envoyer", "il faut que je l'envoie", "tu dois l'envoyer", "prépare le message et envoie", "je ne veux pas envoyer", "le fichier que je t'envoie"]) {
    assert.deepEqual(sends(text, "fr"), { text, send: false }, text);
  }
});

test("en: a trailing send word sends", () => {
  assert.deepEqual(sends("fix the checkout test send", "en"), { text: "fix the checkout test", send: true });
  assert.deepEqual(sends("rerun the build send it", "en"), { text: "rerun the build", send: true });
  assert.deepEqual(sends("Send", "en"), { text: "", send: true });
});

test("en: mid-sentence or bound send is written", () => {
  for (const text of ["send an email to Paul", "I will send", "I'll send", "we need to send", "don't send", "draft it and send", "remember to send it"]) {
    assert.deepEqual(sends(text, "en"), { text, send: false }, text);
  }
});

test("es: a trailing send word sends", () => {
  assert.deepEqual(sends("arregla la prueba del carrito envía", "es"), { text: "arregla la prueba del carrito", send: true });
  assert.deepEqual(sends("vuelve a compilar envía el mensaje", "es"), { text: "vuelve a compilar", send: true });
  assert.deepEqual(sends("Enviar", "es"), { text: "", send: true });
});

test("es: mid-sentence or bound send is written", () => {
  for (const text of ["envía un correo a Pablo", "voy a enviar", "tengo que enviar", "quiero enviar", "no envíes", "lo vas a enviar"]) {
    assert.deepEqual(sends(text, "es"), { text, send: false }, text);
  }
});

test("de: only a standalone command sends (the verb comes last in German sentences)", () => {
  assert.deepEqual(sends("Senden", "de"), { text: "", send: true });
  assert.deepEqual(sends("abschicken", "de"), { text: "", send: true });
  assert.deepEqual(sends("Nachricht senden", "de"), { text: "", send: true });
  for (const text of ["ich werde die Mail senden", "bitte den Bericht an Paul senden", "sende die Datei an Paul", "du musst das abschicken"]) {
    assert.deepEqual(sends(text, "de"), { text, send: false }, text);
  }
});

test("unknown language falls back to French words", () => {
  assert.equal(sends("teste envoie", "pt").send, true);
});

test("nothing to recognise: text kept, no send", () => {
  assert.deepEqual(sends("bonjour", "fr"), { text: "bonjour", send: false });
  assert.deepEqual(sends("", "fr"), { text: "", send: false });
});

test("a punctuated sentence ends before the send word: what precedes does not block it", () => {
  assert.deepEqual(parseDictation("On y va. Envoie.", "fr"), { text: "On y va.", send: true });
  assert.deepEqual(parseDictation("Das ist gut. Senden.", "de"), { text: "Das ist gut.", send: true });
  assert.equal(parseDictation("Je vais l'envoyer.", "fr").send, false);
});

test("a recogniser that follows the spoken language accepts the send words of every language", () => {
  assert.deepEqual(parseDictation("Corrige le test. Envoie.", "en", { isMultilingual: true }), { text: "Corrige le test.", send: true });
  assert.equal(parseDictation("Corrige le test. Envoie.", "en").send, false);
  assert.equal(parseDictation("I will send", "fr", { isMultilingual: true }).send, false);
});

// What Parakeet writes when the send word is said alone after a pause (heard on the machine and reported by the founder).
test("fr: misheard spellings of the send word send when they are a whole utterance", () => {
  for (const heard of ["En voie.", "en voix", "Envoi", "envoyé", "Envoyé.", "envoyez", "En voie !"]) {
    assert.deepEqual(sends(heard, "fr"), { text: "", send: true }, heard);
  }
  assert.deepEqual(sends("Sent.", "en"), { text: "", send: true });
});

test("fr: those spellings inside or at the end of a sentence stay text", () => {
  for (const text of ["un pays en voie de développement", "le message est envoyé", "c'est un pays en voie", "le colis est en voie", "le mail est envoyé", "j'ai reçu l'envoi", "corrige le test en voie"]) {
    assert.deepEqual(sends(text, "fr"), { text, send: false }, text);
  }
  assert.deepEqual(sends("it is sent", "en"), { text: "it is sent", send: false });
});

test("au revoir sends only as a whole utterance or as its own last sentence, never inside a sentence", () => {
  assert.deepEqual(sends("Au revoir.", "fr"), { text: "", send: true });
  assert.deepEqual(sends("au revoir", "fr"), { text: "", send: true });
  // The founder's sample: Parakeet put the send word in the same final, after a period.
  assert.deepEqual(sends("Là je dis envoi. Au revoir.", "fr"), { text: "Là je dis envoi.", send: true });
  assert.deepEqual(sends("Crée une tâche pour demain. Au revoir.", "fr"), { text: "Crée une tâche pour demain.", send: true });
  for (const text of ["merci et au revoir", "il m'a dit au revoir", "je lui ai dit au revoir hier soir", "dis au revoir à Paul"]) assert.deepEqual(sends(text, "fr"), { text, send: false }, text);
});
