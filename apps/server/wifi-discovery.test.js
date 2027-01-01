// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { SERVICE, WifiDiscovery, discoveryId, machineName, lanIpv4 } from "./wifi-discovery.js";

function fakeFactory() {
  const created = [];
  const factory = (options) => {
    const mdns = Object.assign(new EventEmitter(), { options, sent: [], direct: [], destroyed: false });
    mdns.respond = (packet, to, done = to) => { mdns.sent.push(packet); if (to !== done) mdns.direct.push(to); done?.(); };
    mdns.destroy = () => { mdns.destroyed = true; };
    created.push(mdns);
    return mdns;
  };
  return { factory, created };
}

const make = (extra = {}) => {
  const { factory, created } = fakeFactory();
  const logs = [];
  const discovery = new WifiDiscovery({ instanceId: "instance-1", factory, hostname: () => "atelier.local", addresses: () => ["192.168.1.10"], log: (line) => logs.push(line), setTimer: () => null, ...extra });
  return { discovery, created, logs };
};

test("the announce carries v, machine name, a short id and the port and addresses — nothing else", () => {
  const { discovery, created } = make();
  discovery.start({ port: 4243 });
  const answers = created[0].sent[0].answers;
  const txt = answers.find((item) => item.type === "TXT");
  assert.deepEqual(txt.data, ["v=1", "name=atelier", `id=${discoveryId("instance-1")}`, "port=4243", "a=192.168.1.10"]);
  assert.equal(discoveryId("instance-1").length, 12);
  assert.notEqual(discoveryId("instance-1"), "instance-1");
  assert.equal(answers.find((item) => item.type === "SRV").data.port, 4243);
  assert.equal(answers.find((item) => item.type === "PTR").name, SERVICE);
  assert.equal(answers.find((item) => item.type === "A").data, "192.168.1.10");
});

test("it answers browse and resolve queries", () => {
  const { discovery, created } = make();
  discovery.start({ port: 4243 });
  const mdns = created[0];
  mdns.sent.length = 0;
  mdns.emit("query", { questions: [{ name: SERVICE, type: "PTR" }] });
  assert.equal(mdns.sent.length, 1);
  assert.ok(mdns.sent[0].additionals.some((item) => item.type === "SRV"));
  mdns.emit("query", { questions: [{ name: "other._tcp.local", type: "PTR" }] });
  assert.equal(mdns.sent.length, 1, "other services are ignored");
});

test("the phone that asks also gets a direct answer, and only on the local network", () => {
  const { discovery, created } = make();
  discovery.start({ port: 4243 });
  const [mdns] = created;
  mdns.sent.length = 0;
  mdns.emit("query", { questions: [{ name: SERVICE, type: "PTR" }] }, { address: "192.168.1.30", port: 5353, family: "IPv4", size: 40 });
  assert.equal(mdns.sent.length, 2);
  assert.deepEqual(mdns.direct, [{ address: "192.168.1.30", port: 5353 }]);
  mdns.emit("query", { questions: [{ name: SERVICE, type: "PTR" }] }, { address: "8.8.8.8", port: 5353 });
  assert.equal(mdns.direct.length, 1);
});

test("stopping sends a goodbye and closes the socket", () => {
  const { discovery, created } = make();
  discovery.start({ port: 4243 });
  discovery.stop();
  const last = created[0].sent.at(-1);
  assert.ok(last.answers.every((item) => item.ttl === 0));
  assert.equal(created[0].destroyed, true);
  assert.equal(discovery.running, false);
  discovery.stop();
});

test("no multicast: one quiet line, no crash, no spam", () => {
  const { discovery, created, logs } = make();
  discovery.start({ port: 4243 });
  created[0].emit("error", Object.assign(new Error("x"), { code: "EADDRNOTAVAIL" }));
  assert.equal(discovery.running, false);
  discovery.start({ port: 4243 });
  created[1].emit("error", Object.assign(new Error("x"), { code: "EADDRNOTAVAIL" }));
  assert.equal(logs.length, 1);
  const throwing = make({ factory: () => { throw new Error("no socket"); } });
  throwing.discovery.start({ port: 1 });
  assert.equal(throwing.discovery.running, false);
});

test("machine names become safe labels", () => {
  assert.equal(machineName("mon-pc.local"), "mon-pc");
  assert.equal(machineName("..."), "Noyau");
  assert.equal(machineName("PC de Léa"), "PC de Léa");
});

test("an alias is announced after the interfaces' own addresses, and a virtual machine bridge not at all", () => {
  const v4 = (address, netmask = "255.255.255.0") => ({ family: "IPv4", internal: false, address, netmask });
  assert.deepEqual(lanIpv4({
    en0: [v4("192.168.50.11", "255.255.255.255"), v4("192.168.50.10")],
    en1: [v4("192.168.50.12")],
    bridge100: [v4("192.168.64.1")],
  }), ["192.168.50.10", "192.168.50.12", "192.168.50.11"]);
});
