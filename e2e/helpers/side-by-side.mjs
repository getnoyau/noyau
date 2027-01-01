// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "@playwright/test";

/**
 * Runs the same scenario for several cases at once in one test, when nearly all its time is waiting: the waits overlap instead of adding up.
 * Every case runs to its end and cleans up after itself; then the test fails with each case that failed, named.
 */
export async function sideBySide(cases, run, nameOf = String) {
  const results = await Promise.allSettled(cases.map((item) => test.step(nameOf(item), () => run(item))));
  const failed = results.flatMap(({ reason, status }, index) => (status === "rejected" ? [{ name: nameOf(cases[index]), reason }] : []));
  if (!failed.length) return;
  const error = new Error(failed.map(({ name, reason }) => `${name}: ${reason?.message ?? reason}`).join("\n\n"));
  error.stack = `${error.message}\n${failed.map(({ reason }) => reason?.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n")).join("\n")}`;
  throw error;
}
