// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pairing of two Noyau, wired: the keeper (this machine receives) and the source (this machine is copied).
import os from "node:os";
import path from "node:path";
import { readJsonFile } from "../json-file.js";
import { createAuto } from "./auto.js";
import { ChangeWatch, units } from "./change.js";
import { discover } from "./discover.js";
import { PeerKeeper } from "./keeper.js";
import { PeerMember, standbyState } from "./member.js";
import { syncGroup } from "./source-group.js";
import { Takeover, takeoverResult } from "./takeover.js";
import { PeerSchedule } from "./schedule.js";
import { PeerSource } from "./source.js";
import { discoveryId, machineName } from "../wifi-discovery.js";

/** How often the active machine asks whether another took over, and brings the group up to date. */
const WATCH_MS = 30_000;

/**
 * Before anything reads the restored state or acts on its own: a takeover just applied is concluded, and a machine that
 * was replaced while it was off learns it.
 * @param {{ dataDir: string, workspaceRoot: string, instanceId: string, spki: () => Promise<string | null>, hold: () => Promise<any>,
 *   release?: () => Promise<any>, freeze?: () => void, log: (message: string) => void }} options
 */
export async function bootPeers({ dataDir, workspaceRoot, instanceId, spki, hold, release, freeze = () => {}, log }) {
  const home = os.homedir();
  const name = machineName();
  const keeper = new PeerKeeper({ dataDir, instanceId, name, spki });
  const source = new PeerSource({ dataDir, home, instanceId, name, log, self: async () => ({ pin: await spki() || "", addresses: [] }) });
  const projects = () => [];
  const member = new PeerMember({ dataDir, home, keeper, source, projects: () => projects(), hold, log });
  let taken;
  try {
    taken = await new Takeover({ dataDir, home, workspaceRoot, member, release }).finish();
  } catch (error) {
    // Noyau starts all the same, with nothing going out, and says why.
    log(`takeover not finished: ${error.message}`);
    await hold();
    return { taken: { status: "failed", reason: String(error.message).slice(0, 300), at: new Date().toISOString(), held: [], failed: [] } };
  }
  // With automatic takeover on, the active computer starts stopped: nothing goes out before a majority answers.
  const lead = async () => {
    const { groupId } = await source.saved();
    const list = groupId && await member.groups.get(groupId);
    if (list?.auto && list.activeId === (await member.identity()).id) freeze();
  };
  if (taken) { await lead(); return { taken }; }
  const saved = Object.entries(await readJsonFile(path.join(dataDir, "projects.json"), {})).map(([id, project]) => ({ id, name: project.name, root: project.rootPath }));
  member.options.projects = () => saved;
  await member.check({ timeoutMs: 3000 }).catch((error) => log(`group: ${error.message}`));
  await lead();
  return { taken: null };
}

/**
 * @param {{ dataDir: string, workspaceRoot: string, instanceId: string, spki: () => Promise<string | null>, addresses: () => { host: string, port: number }[],
 *   projects: () => { id: string, name?: string, root: string }[], uploadNames: () => Record<string, string>, backup: import("../backup/service.js").BackupService,
 *   flush: () => Promise<any>, notify: (entry: any) => any, audit: (action: string, details: object) => void, log: (message: string) => void,
 *   hold: () => Promise<any>, onStandby: () => any, stopAgents?: () => Promise<any>, signedIn?: (engine: string) => Promise<boolean>, unfinished?: object | null,
 *   outgoing?: ReturnType<typeof import("../backup/outgoing-hold.js").createOutgoingHold> | null,
 *   restart?: () => Promise<boolean>, restartable?: () => Promise<boolean> }} options
 */
export function createPeers({ dataDir, workspaceRoot, instanceId, spki, addresses, projects, uploadNames, backup, flush, notify, audit, log, hold, onStandby, stopAgents, signedIn, unfinished = null,
  outgoing = null, restart, restartable }) {
  const name = machineName();
  const home = os.homedir();
  const keeper = new PeerKeeper({ dataDir, instanceId, name, spki, addresses, audit });
  // A test server never looks at the real network.
  const search = () => (process.env.NOYAU_TEST_PAIRING_LOOPBACK === "1" ? Promise.resolve([]) : discover({ ownId: discoveryId(instanceId) }));
  let member = null;
  const source = new PeerSource({ dataDir, home, instanceId, name, workspaceRoot, projects, uploadNames, flush, notify, audit, log, discover: search,
    choice: () => backup.settings(), busy: () => Boolean(backup.progress),
    // A test server is reached on loopback, which is never among the addresses of the network.
    self: async () => ({ pin: await spki() || "", addresses: addresses() }),
    superseded: () => { void member.check().catch((error) => log(`group: ${error.message}`)); } });
  member = new PeerMember({ dataDir, home, keeper, source, projects, hold, onStandby, stopAgents, audit, log });
  const takeover = new Takeover({ dataDir, home, workspaceRoot, member, signedIn });
  // Not while a takeover waits to be concluded: the group stays as it is until then.
  const auto = outgoing && !unfinished ? createAuto({ dataDir, member, takeover, source, outgoing, stopAgents, restart, restartable, notify, audit, log }) : null;
  const schedule = new PeerSchedule({ source, watch: new ChangeWatch({ list: () => units({ dataDir, home, projects: projects() }) }), log });
  // Apart from the copies: these go on while outgoing actions are paused, so that the group learns who leads it.
  let watching = null;
  const keepGroup = () => {
    watching ||= (async () => {
      // A takeover not finished leaves the group as it is until a start concludes it.
      if (unfinished || await member.check()) return;
      const before = (await source.saved()).destinations.length;
      await syncGroup(source);
      // A member just given a copy does not wait for the next pass; copies still paused stay so.
      if (schedule.timer && (await source.saved()).destinations.length > before) await schedule.tick();
    })().catch((error) => log(`group: ${error.message}`)).finally(() => { watching = null; });
    return watching;
  };
  const watch = () => { setInterval(() => { void keepGroup(); }, WATCH_MS).unref(); void keepGroup(); auto?.start(); };
  /** What the screen shows of the group, on top of the pairings. */
  const state = async () => ({ offers: await takeover.offers(), standby: await standbyState(dataDir), takeover: unfinished || await takeoverResult(dataDir), auto: await auto?.state() ?? null });
  return { keeper, source, schedule, member, takeover, auto, discover: search, watch, state };
}
