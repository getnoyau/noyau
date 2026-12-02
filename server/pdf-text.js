// SPDX-License-Identifier: AGPL-3.0-only
// Texte des PDF joints aux notes, pour la recherche. Extraction dans un worker borné (temps, mémoire, pages).
import { Worker } from "node:worker_threads";

export const PDF_TEXT_MAX_CHARS = 200_000;
const WORKER = new URL("./pdf-text-worker.mjs", import.meta.url);

export const isPdf = (data) => Buffer.isBuffer(data) && data.subarray(0, 1024).includes("%PDF-");

// Renvoie le texte du PDF, ou "" (PDF scanné, protégé, illisible ou trop long à lire).
export function extractPdfText(data, { timeoutMs = 20_000, maxChars = PDF_TEXT_MAX_CHARS, maxPages = 300, memoryMb = 256 } = {}) {
  if (!isPdf(data)) return Promise.resolve("");
  return new Promise((resolve) => {
    let done = false;
    const copy = Uint8Array.from(data).buffer;
    const worker = new Worker(WORKER, { workerData: { data: copy, maxChars, maxPages }, transferList: [copy], resourceLimits: { maxOldGenerationSizeMb: memoryMb }, stdout: true, stderr: true });
    const finish = (text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      resolve(String(text || ""));
    };
    const timer = setTimeout(() => finish(""), timeoutMs);
    worker.once("message", (message) => finish(message?.text));
    worker.once("error", () => finish(""));
    worker.once("exit", () => finish(""));
  });
}
