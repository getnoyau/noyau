// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { passkeyDevice, passkeyDeviceName, passkeyHostUsable, passkeyLabel } from "./passkey-label.js";

test("passkey label follows the device", () => {
  const cases = [
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", 5, "iphone", "Face ID / Touch ID", "iPhone"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 5, "ipad", "Face ID / Touch ID", "iPad"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", 0, "mac", "Touch ID", "Mac"],
    ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36", 5, "android", "empreinte", "Android"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", 0, "windows", "Windows Hello", "PC Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0", 0, "other", "clé d’accès", "Ordinateur"],
  ];
  for (const [ua, touch, device, label, name] of cases) {
    assert.equal(passkeyDevice(ua, touch), device, ua);
    assert.equal(passkeyLabel(device), label); assert.equal(passkeyDeviceName(device), name);
  }
});

test("passkeys need a secure context and a domain name", () => {
  assert.equal(passkeyHostUsable("noyau.example", true), true);
  assert.equal(passkeyHostUsable("localhost", true), true);
  assert.equal(passkeyHostUsable("noyau.example", false), false);
  assert.equal(passkeyHostUsable("192.168.1.20", true), false);
  assert.equal(passkeyHostUsable("::1", true), false);
});
