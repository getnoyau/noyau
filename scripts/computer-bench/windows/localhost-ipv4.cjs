// SPDX-License-Identifier: AGPL-3.0-only
// Preloaded into the bench's Node: this Windows resolves "localhost" to ::1 only, while the fake sites listen on IPv4.
const dns = require("node:dns");
const lookup = dns.lookup;
dns.lookup = function patched(hostname, options, callback) {
  if (typeof options === "function") { callback = options; options = {}; }
  if (hostname !== "localhost") return lookup.call(dns, hostname, options, callback);
  const answer = { address: "127.0.0.1", family: 4 };
  if (typeof options === "object" && options?.all) process.nextTick(callback, null, [answer]);
  else process.nextTick(callback, null, answer.address, answer.family);
};
