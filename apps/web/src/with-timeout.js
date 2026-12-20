// SPDX-License-Identifier: AGPL-3.0-only
// Rejects when a promise has not settled in time; the promise itself keeps running.
export function withTimeout(promise, ms, message = "Timed out") {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

// Cache Storage can stop answering after an unclean shutdown: never wait on it longer than this.
export const BROWSER_STORAGE_MS = 3000;
