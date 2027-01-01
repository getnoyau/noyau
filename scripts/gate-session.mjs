// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue, this side of gate-line.mjs: one connection to the CI machine for a whole run, so that its place in the line is waited for once.
import { ENDED_PREFIX } from "./gate-line.mjs";
import { eachLine } from "./merge-queue-batch.mjs";

// Shorter than the wait of the other side: a request never meets a connection that is closing.
const REUSED_FOR_MS = 120_000;
const KEPT_ERRORS = 4000;

/** connect(request) -> the child process of a new connection. */
export class GateSession {
  constructor(connect, { reusedForMs = REUSED_FOR_MS } = {}) {
    this.connect = connect;
    this.reusedForMs = reusedForMs;
    this.child = null;
    this.restingSince = 0;
  }

  /** Gates one tree and resolves with its exit code. onLine gets each line it prints, onError what it says on stderr. Rejects when the connection ends first. */
  run({ incoming, request }, { onLine = () => {}, onError = () => {} } = {}) {
    if (this.child && Date.now() - this.restingSince > this.reusedForMs) this.end();
    const child = this.child ??= this.open(request);
    return new Promise((resolve, reject) => {
      let errors = "";
      const settle = (act) => { child.off("gate-ended", onEnded); child.off("error", onCut); child.off("close", onCut); child.stdout.off("data", read); child.stderr.off("data", readErrors); act(); };
      const onEnded = (code) => settle(() => { this.restingSince = Date.now(); resolve({ code, errors: errors.trim() }); });
      const onCut = (reason) => settle(() => reject(new Error(reason instanceof Error ? reason.message : `exit ${reason}: ${errors.trim() || "no verdict"}`)));
      const read = eachLine((line) => { if (line.startsWith(ENDED_PREFIX)) child.emit("gate-ended", Number(line.slice(ENDED_PREFIX.length))); else onLine(line); });
      const readErrors = (chunk) => { errors = `${errors}${chunk}`.slice(-KEPT_ERRORS); onError(chunk); };
      child.stdout.on("data", read);
      child.stderr.on("data", readErrors);
      child.on("gate-ended", onEnded);
      child.on("error", onCut);
      child.on("close", onCut);
      child.stdin.write(`${JSON.stringify({ incoming, request })}\n`);
    });
  }

  open(request) {
    const child = this.connect(request);
    child.stdout.setEncoding("utf8");
    child.stdin.on("error", () => { /* said by "close" */ });
    const forget = () => { if (this.child === child) this.child = null; };
    child.on("close", forget);
    child.on("error", forget);
    return child;
  }

  /** Gives the place back. */
  end() {
    this.child?.stdin.end();
    this.child = null;
  }
}
