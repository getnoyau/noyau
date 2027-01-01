// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownAddress } from "./own-address.js";

const isOwn = ownAddress({ ports: [4242, 4243], names: () => ["noyau.local", "alex.home.example"], isOwnName: (host) => host === "studio.local", addresses: () => ["192.168.1.20"] });

test("every address of this Noyau is known, and nothing else on the same computer or network", () => {
  for (const address of ["http://localhost:4242/", "https://127.0.0.1:4243/?session=a", "http://[::1]:4242", "http://noyau.local", "https://noyau.local:4243/", "http://192.168.1.20:4242", "https://studio.local:4243", "https://alex.home.example/?view=notes"]) assert.equal(isOwn(address), true, address);
  for (const address of ["http://localhost:4547/", "http://localhost/", "http://192.168.1.1/", "http://192.168.1.21:4242", "https://studio.local/", "https://example.com/?next=noyau.local", "nothing"]) assert.equal(isOwn(address), false, address);
});
