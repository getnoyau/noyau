// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HardwareService } from "./hardware-service.js";

test("HardwareService reads simulated hwmon and thermal zone sensors", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hw-test-"));
  const hwmonDir = path.join(root, "hwmon");
  const thermalDir = path.join(root, "thermal");
  const powerSupplyDir = path.join(root, "power_supply");

  // Mock coretemp
  const coretempDir = path.join(hwmonDir, "hwmon0");
  await fs.mkdir(coretempDir, { recursive: true });
  await fs.writeFile(path.join(coretempDir, "name"), "coretemp\n");
  await fs.writeFile(path.join(coretempDir, "temp1_input"), "75000\n");
  await fs.writeFile(path.join(coretempDir, "temp1_label"), "Package id 0\n");

  // Mock dell_ddv with fan and ambient/skin temperature
  const dellDir = path.join(hwmonDir, "hwmon1");
  await fs.mkdir(dellDir, { recursive: true });
  await fs.writeFile(path.join(dellDir, "name"), "dell_ddv\n");
  await fs.writeFile(path.join(dellDir, "temp1_input"), "74000\n");
  await fs.writeFile(path.join(dellDir, "temp1_label"), "CPU\n");
  await fs.writeFile(path.join(dellDir, "temp2_input"), "68000\n");
  await fs.writeFile(path.join(dellDir, "temp2_label"), "Ambient\n");
  await fs.writeFile(path.join(dellDir, "fan1_input"), "3200\n");

  // Mock thermal zone TSKN
  const zoneDir = path.join(thermalDir, "thermal_zone0");
  await fs.mkdir(zoneDir, { recursive: true });
  await fs.writeFile(path.join(zoneDir, "type"), "TSKN\n");
  await fs.writeFile(path.join(zoneDir, "temp"), "69000\n");

  // Mock x86_pkg_temp thermal zone at 100°C (ACPI artifact to ignore when hwmon is present)
  const zonePkgDir = path.join(thermalDir, "thermal_zone1");
  await fs.mkdir(zonePkgDir, { recursive: true });
  await fs.writeFile(path.join(zonePkgDir, "type"), "x86_pkg_temp\n");
  await fs.writeFile(path.join(zonePkgDir, "temp"), "100000\n");

  // Mock battery
  const batDir = path.join(powerSupplyDir, "BAT0");
  await fs.mkdir(batDir, { recursive: true });
  await fs.writeFile(path.join(batDir, "capacity"), "85\n");
  await fs.writeFile(path.join(batDir, "status"), "Discharging\n");

  const service = new HardwareService({ hwmonDir, thermalDir, powerSupplyDir, readTemperatures: null });
  const data = await service.read();

  assert.equal(data.cpuTemp, 75);
  // The skin probe read 68 from dell_ddv then 69 from TSKN
  assert.equal(data.skinTemp, 69);
  assert.equal(data.fanRpm, 3200);
  assert.equal(data.battery.percent, 85);
  assert.equal(data.battery.status, "Discharging");
  assert.equal(data.state, "hot"); // skin >= 68 => hot
  assert.ok(data.memory.totalMb > 0);
  assert.ok(data.cpu.cores > 0);

  await fs.rm(root, { recursive: true, force: true });
});

test("HardwareService handles missing sensors without crashing", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hw-empty-"));
  const service = new HardwareService({
    hwmonDir: path.join(root, "hwmon"),
    thermalDir: path.join(root, "thermal"),
    powerSupplyDir: path.join(root, "power_supply"),
    readTemperatures: null,
  });

  const data = await service.read();
  assert.equal(data.cpuTemp, null);
  assert.equal(data.skinTemp, null);
  assert.equal(data.fanRpm, null);
  assert.equal(data.battery, null);
  assert.equal(data.state, "normal");
  assert.ok(data.memory.percent >= 0);

  await fs.rm(root, { recursive: true, force: true });
});
