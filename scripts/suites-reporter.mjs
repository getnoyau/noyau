// SPDX-License-Identifier: AGPL-3.0-only
// Playwright reporter of the automatic suites: writes each spec file's results as soon as all its tests are over, so a
// step stopped halfway resumes with the other files. NOYAU_SUITES_FINISHED names the file, one JSON object per line.
import fs from "node:fs";
import path from "node:path";

export default class FinishedSpecsReporter {
  constructor() {
    this.output = process.env.NOYAU_SUITES_FINISHED;
    this.pending = new Map(); // spec file -> ids of the tests not over yet
    this.tests = new Map(); // spec file -> its tests, every project included
  }

  printsToStdio() { return false; }

  onBegin(config, suite) {
    this.rootDir = config.rootDir;
    for (const test of suite.allTests()) {
      const file = this.specFile(test);
      if (!this.tests.has(file)) { this.tests.set(file, []); this.pending.set(file, new Set()); }
      this.tests.get(file).push(test);
      this.pending.get(file).add(test.id);
    }
    this.write({ planned: [...this.tests.keys()] });
  }

  onTestEnd(test, result) {
    if (!isOver(test, result)) return;
    const file = this.specFile(test);
    const pending = this.pending.get(file);
    if (!pending?.delete(test.id) || pending.size) return;
    const specs = this.tests.get(file).map((each) => ({ title: each.title, file: this.relative(each.location.file), line: each.location.line, tests: [{ status: each.outcome() }] }));
    this.write({ file, specs });
  }

  // A test written in a shared helper belongs to the spec file that calls it.
  specFile(test) {
    let suite = test.parent;
    while (suite && suite.type !== "file") suite = suite.parent;
    return this.relative(suite?.location?.file || test.location.file);
  }

  relative(file) { return path.relative(this.rootDir, file).split(path.sep).join("/"); }

  write(entry) { if (this.output) fs.appendFileSync(this.output, `${JSON.stringify(entry)}\n`); }
}

// A failed test, or one skipped because an earlier one of its group failed, runs again while it has retries left.
function isOver(test, result) {
  return result.status !== "interrupted" && (result.status === test.expectedStatus || result.retry >= test.retries);
}
