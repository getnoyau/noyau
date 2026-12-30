// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Temperatures of an Apple silicon Mac. macOS has no command for them without administrator rights: its own script runner
// asks the sensors, which takes about a tenth of a second and installs nothing.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const TIMEOUT_MS = 5000;
// A sensor that is asleep answers with an absurd value.
const MIN_DEGREES = 1;
const MAX_DEGREES = 130;

const SCRIPT = `
ObjC.import("Foundation");
ObjC.bindFunction("IOHIDEventSystemClientCreate", ["id", ["id"]]);
ObjC.bindFunction("IOHIDEventSystemClientSetMatching", ["int", ["id", "id"]]);
ObjC.bindFunction("IOHIDEventSystemClientCopyServices", ["id", ["id"]]);
ObjC.bindFunction("IOHIDServiceClientCopyProperty", ["id", ["id", "id"]]);
ObjC.bindFunction("IOHIDServiceClientCopyEvent", ["id", ["id", "int64", "int32", "int64"]]);
ObjC.bindFunction("IOHIDEventGetFloatValue", ["double", ["id", "int32"]]);
const TEMPERATURE = 15;
const client = $.IOHIDEventSystemClientCreate($());
$.IOHIDEventSystemClientSetMatching(client, $({ PrimaryUsagePage: 0xff00, PrimaryUsage: 5 }));
const services = $.IOHIDEventSystemClientCopyServices(client);
const found = [];
for (let index = 0; index < services.count; index += 1) {
  const service = services.objectAtIndex(index);
  const event = $.IOHIDServiceClientCopyEvent(service, TEMPERATURE, 0, 0);
  if (event.isNil()) continue;
  found.push([ObjC.unwrap($.IOHIDServiceClientCopyProperty(service, $("Product"))), $.IOHIDEventGetFloatValue(event, TEMPERATURE << 16)]);
}
JSON.stringify(found);
`;

const runScript = () => run("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT], { encoding: "utf8", timeout: TIMEOUT_MS }).then(({ stdout }) => stdout);

/** The hottest point of the processor and of the storage, in whole degrees; null when the Mac does not say. */
export async function readMacTemperatures({ read = runScript } = {}) {
  /** @type {[string, number][]} */
  const sensors = JSON.parse(await read()).filter(([name, degrees]) => typeof name === "string" && degrees >= MIN_DEGREES && degrees <= MAX_DEGREES);
  const hottest = (pattern) => {
    const values = sensors.filter(([name]) => pattern.test(name)).map(([, degrees]) => degrees);
    return values.length ? Math.round(Math.max(...values)) : null;
  };
  return { cpuTemp: hottest(/tdie|^(?:pACC|eACC) /i), ssdTemp: hottest(/^NAND /i) };
}
