// SPDX-License-Identifier: AGPL-3.0-only
// A promise that answers in time or fails: a frozen browser or helper must never leave a request waiting for ever.
export class DeadlineError extends Error {
  constructor(message) {
    super(message);
    this.name = "DeadlineError";
    this.statusCode = 504;
  }
}

/** Resolves like the promise, or rejects with a DeadlineError after limitMs. A later rejection of the promise is ignored. */
export function withDeadline(promise, limitMs, message = "No answer in time.") {
  let timer = null;
  const deadline = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new DeadlineError(message)), limitMs); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}
