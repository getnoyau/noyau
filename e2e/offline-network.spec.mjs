// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { expect, test } from "@playwright/test";

// A public address by number: no name to look up, so only the network itself can refuse.
const OUTSIDE = "1.1.1.1";
const HELP = "tests can reach real sites on this machine: it lacks the noyau-offline group and its firewall rule (scripts/test-vm/provision.sh)";

const reaches = (host, port) => new Promise((resolve) => {
  const socket = net.connect({ host, port, timeout: 5000 });
  const end = (isReached) => { socket.destroy(); resolve(isReached); };
  socket.on("connect", () => end(true));
  socket.on("error", () => end(false));
  socket.on("timeout", () => end(false));
});

test("no test reaches a real site: not the spec, not the browser, not a program it starts", async ({ page, baseURL }) => {
  test.skip(!fs.existsSync("/etc/noyau-test-machine"), "only the test machine promises it (scripts/test-vm/provision.sh)");
  // What the tests need stays: the servers of this machine.
  expect((await page.goto(`${baseURL}/e2e/admin-center.html`)).ok()).toBe(true);
  expect(await reaches(OUTSIDE, 443), HELP).toBe(false);
  await expect(page.goto(`http://${OUTSIDE}/`, { timeout: 10_000 }), HELP).rejects.toThrow(/ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|refused|connect/i);
  const { code } = await new Promise((resolve) => { execFile("curl", ["-sS", "-m", "5", "-o", "/dev/null", `http://${OUTSIDE}/`], (error) => resolve({ code: error?.code ?? 0 })); });
  expect(code, HELP).not.toBe(0);
});
