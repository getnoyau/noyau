// SPDX-License-Identifier: AGPL-3.0-only
// Extraction du texte d'un PDF, dans un worker : pdfjs analyse dans le fil courant sous Node, un gros PDF bloquerait le serveur.
import { parentPort, workerData } from "node:worker_threads";

// Node 20 (production) n'a pas Promise.withResolvers, que pdfjs 6 utilise.
Promise.withResolvers ??= function withResolvers() {
  let resolve;
  let reject;
  const promise = new this((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};

const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
const { data, maxChars, maxPages } = workerData;

const task = getDocument({ data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, stopAtErrors: false, verbosity: 0 });
let text = "";
let pages = 0;
try {
  const doc = await task.promise;
  pages = doc.numPages;
  for (let number = 1; number <= Math.min(pages, maxPages) && text.length < maxChars; number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    let line = "";
    for (const item of content.items) {
      if (typeof item.str !== "string") continue;
      line += item.str;
      if (item.hasEOL) { text += `${line.trim()}\n`; line = ""; }
    }
    if (line.trim()) text += `${line.trim()}\n`;
    text += "\n";
    page.cleanup();
  }
} finally {
  await task.destroy().catch(() => {});
}
parentPort.postMessage({ text: text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, maxChars), pages });
