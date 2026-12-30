// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { HardwareService } from "./hardware-service.js";
import { readMacTemperatures } from "./mac-temperatures.js";

const SENSORS = [["PMU tdie1", 41.2], ["PMU tdie9", 58.6], ["PMU tdev8", -9201.1], ["PMU tcal", 51.8], ["NAND CH0 temp", 34.4], [null, 60]];

test("the processor temperature is its hottest point, without sleeping sensors or the calibration value", async () => {
  assert.deepEqual(await readMacTemperatures({ read: async () => JSON.stringify(SENSORS) }), { cpuTemp: 59, ssdTemp: 34 });
  assert.deepEqual(await readMacTemperatures({ read: async () => "[]" }), { cpuTemp: null, ssdTemp: null });
});

test("the dashboard gets it on a Mac, and nothing instead of an error when the Mac does not answer", async () => {
  const folders = { hwmonDir: "/none", thermalDir: "/none", powerSupplyDir: "/none" };
  const hot = await new HardwareService({ ...folders, readTemperatures: async () => ({ cpuTemp: 84, ssdTemp: 40 }) }).read();
  assert.deepEqual([hot.cpuTemp, hot.ssdTemp, hot.state], [84, 40, "hot"]);
  const silent = await new HardwareService({ ...folders, readTemperatures: async () => { throw new Error("no answer"); } }).read();
  assert.deepEqual([silent.cpuTemp, silent.state], [null, "normal"]);
});

test("this Mac answers for real", { skip: process.platform !== "darwin" || process.arch !== "arm64" || Boolean(process.env.CI) }, async () => {
  const { cpuTemp } = await readMacTemperatures();
  assert.ok(cpuTemp > 5 && cpuTemp < 120, `read ${cpuTemp}`);
});
