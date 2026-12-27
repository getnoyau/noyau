// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pairing of two Noyau, wired: the keeper (this machine receives) and the source (this machine is copied).
import os from "node:os";
import { ChangeWatch, units } from "./change.js";
import { discover } from "./discover.js";
import { PeerKeeper } from "./keeper.js";
import { PeerSchedule } from "./schedule.js";
import { PeerSource } from "./source.js";
import { discoveryId, machineName } from "../wifi-discovery.js";

/**
 * @param {{ dataDir: string, workspaceRoot: string, instanceId: string, spki: () => Promise<string | null>, addresses: () => { host: string, port: number }[],
 *   projects: () => { id: string, name?: string, root: string }[], uploadNames: () => Record<string, string>, backup: import("../backup/service.js").BackupService,
 *   flush: () => Promise<any>, notify: (entry: any) => any, audit: (action: string, details: object) => void, log: (message: string) => void }} options
 */
export function createPeers({ dataDir, workspaceRoot, instanceId, spki, addresses, projects, uploadNames, backup, flush, notify, audit, log }) {
  const name = machineName();
  const home = os.homedir();
  const keeper = new PeerKeeper({ dataDir, instanceId, name, spki, addresses, audit });
  // A test server never looks at the real network.
  const search = () => (process.env.NOYAU_TEST_PAIRING_LOOPBACK === "1" ? Promise.resolve([]) : discover({ ownId: discoveryId(instanceId) }));
  const source = new PeerSource({ dataDir, home, instanceId, name, workspaceRoot, projects, uploadNames, flush, notify, audit, log, discover: search,
    choice: () => backup.settings(), busy: () => Boolean(backup.progress) });
  const schedule = new PeerSchedule({ source, watch: new ChangeWatch({ list: () => units({ dataDir, home, projects: projects() }) }), log });
  return { keeper, source, schedule, discover: search };
}
