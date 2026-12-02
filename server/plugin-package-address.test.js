// SPDX-License-Identifier: AGPL-3.0-only
// Plugin downloads and plugin network calls must not reach internal hosts through NAT64 or 6to4 IPv6 forms.
import assert from "node:assert/strict";
import test from "node:test";
import { isPublicAddress } from "./plugin-package.js";

test("isPublicAddress refuses internal IPv4 carried by IPv6 translation prefixes", () => {
  for (const address of ["64:ff9b::7f00:1", "64:ff9b::a00:1", "2002:7f00:1::1", "2002:c0a8:101::1", "::ffff:127.0.0.1", "::1", "fe80::1", "fd00::1", "10.0.0.1", "169.254.169.254", "not-an-ip"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ["93.184.216.34", "2606:4700::1111", "[2a00:1450:4007:80b::200e]"]) assert.equal(isPublicAddress(address), true, address);
});
