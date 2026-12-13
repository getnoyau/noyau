// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { keepsStoredKey } from "./stored-key.js";

test("a stored key stays with its host", () => {
  assert.equal(keepsStoredKey("https://api.example.com/v1", "https://api.example.com/v2"), true);
  assert.equal(keepsStoredKey("https://api.example.com", "https://API.example.com:443/"), true);
  assert.equal(keepsStoredKey("http://api.example.com:8443", "https://api.example.com:8443"), true);
  assert.equal(keepsStoredKey("", ""), true);
  assert.equal(keepsStoredKey("ssh://noyau@10.0.0.5:8790", "ssh://ops@10.0.0.5:8790"), true);
});

test("another host, another port or a lost TLS does not keep it", () => {
  assert.equal(keepsStoredKey("https://api.example.com", "https://other.example.com"), false);
  assert.equal(keepsStoredKey("https://api.example.com", "https://api.example.com:8443"), false);
  assert.equal(keepsStoredKey("https://api.example.com:8443", "http://api.example.com:8443"), false);
  assert.equal(keepsStoredKey("https://api.example.com", "https://api.example.com.evil.example"), false);
  assert.equal(keepsStoredKey("https://api.example.com", "https://api.example.com@evil.example"), false);
  assert.equal(keepsStoredKey("https://api.example.com", "not a url"), false);
  assert.equal(keepsStoredKey("", "https://api.example.com"), false);
});
