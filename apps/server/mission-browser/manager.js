// SPDX-License-Identifier: AGPL-3.0-only
// Mission browsers: one shared headless Chromium, one isolated context per agent, closed when nobody uses it.
import path from "node:path";
import fs from "node:fs/promises";
import { withDeadline } from "../deadline.js";
import { killChromium, launchChromium } from "../heavy-chromium.js";
import { logEvent } from "../observability.js";
import { MissionBrowserSession } from "./session.js";
import { findFfmpeg, listRecordings, readRecording, recordingFramePath, recordingVideoPath } from "./recording.js";

const IDLE_CLOSE_MS = 15 * 60_000;
const SWEEP_INTERVAL_MS = 60_000;
const MAX_OPEN_BROWSERS = 6;
const PING_LIMIT_MS = 10_000;
const CLOSE_LIMIT_MS = 3000;

async function defaultLaunch() {
  try {
    await import("playwright");
  } catch {
    throw Object.assign(new Error("The mission browser needs Chromium (playwright), which is not installed on this server."), { statusCode: 503 });
  }
  try {
    return await launchChromium({ args: ["--disable-background-networking", "--disable-sync", "--no-first-run", "--disable-features=DnsOverHttps"] });
  } catch (error) {
    if (!/Executable doesn't exist/.test(error?.message || "")) throw error;
    throw Object.assign(new Error("The mission browser needs Chromium: run `npx playwright install chromium` on this server."), { statusCode: 503 });
  }
}

export class MissionBrowsers {
  constructor({ dataDir, blockedPorts = [], launch = defaultLaunch, kill = killChromium, now = () => Date.now(), callLimitMs, pingLimitMs = PING_LIMIT_MS }) {
    this.root = path.join(dataDir, "mission-browser");
    this.blockedPorts = blockedPorts;
    this.launch = launch;
    this.kill = kill;
    this.callLimitMs = callLimitMs;
    this.pingLimitMs = pingLimitMs;
    this.checking = null;
    this.now = now;
    this.sessions = new Map();
    this.opening = new Map();
    this.browser = null;
    this.ffmpegPath = undefined;
    this.sweeper = setInterval(() => this.sweep().catch(() => {}), SWEEP_INTERVAL_MS);
    this.sweeper.unref?.();
  }

  dirOf(sessionId) {
    return path.join(this.root, sessionId);
  }

  recordingsDirOf(sessionId) {
    return path.join(this.dirOf(sessionId), "recordings");
  }

  get(sessionId) {
    return this.sessions.get(sessionId) || null;
  }

  async open(sessionId, { viewport } = {}) {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;
    if (this.opening.has(sessionId)) return this.opening.get(sessionId);
    const pending = this.create(sessionId, { viewport }).finally(() => this.opening.delete(sessionId));
    this.opening.set(sessionId, pending);
    return pending;
  }

  async create(sessionId, { viewport }) {
    if (this.sessions.size >= MAX_OPEN_BROWSERS) await this.closeLeastRecent();
    if (!this.browser?.isConnected?.()) {
      const browser = await this.launch();
      this.browser = browser;
      browser.on?.("disconnected", () => this.drop(browser));
    }
    const browser = this.browser;
    const session = new MissionBrowserSession({ sessionId, browser, dir: this.dirOf(sessionId), blockedPorts: this.blockedPorts, viewport, now: this.now, callLimitMs: this.callLimitMs, onTimeout: () => this.checkBrowser(browser) });
    try { await session.start(); } catch (error) { await session.close(); throw error; }
    this.sessions.set(sessionId, session);
    return session;
  }

  // The browser is gone, or as good as gone: its sessions end and the next open starts a new one.
  drop(browser) {
    if (this.browser === browser) this.browser = null;
    for (const [id, session] of [...this.sessions]) {
      if (session.browser !== browser) continue;
      this.sessions.delete(id);
      session.broadcast("closed", {});
    }
  }

  // A call ran out of time: one stuck page, or the whole browser? Only a browser that does not answer either is ended.
  checkBrowser(browser) {
    this.checking ??= this.ping(browser).catch(() => {
      logEvent("warn", "agent_browser_frozen", { killed: this.kill(browser), sessions: this.sessions.size });
      this.drop(browser);
    }).finally(() => { this.checking = null; });
    return this.checking;
  }

  async ping(browser) {
    const answer = async () => {
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send("Browser.getVersion");
      await cdp.detach();
    };
    await withDeadline(answer(), this.pingLimitMs);
  }

  ffmpeg() {
    if (this.ffmpegPath === undefined) this.ffmpegPath = findFfmpeg();
    return this.ffmpegPath;
  }

  stopRecording(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) throw Object.assign(new Error("The mission browser is not open."), { statusCode: 404 });
    return session.stopRecording({ ffmpegPath: this.ffmpeg() });
  }

  async close(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    this.sessions.delete(sessionId);
    await session.close();
    if (!this.sessions.size) await this.shutdownBrowser();
    return true;
  }

  // An agent deleted for good takes its browser profile and recordings with it.
  async purge(sessionId) {
    await this.close(sessionId);
    await fs.rm(this.dirOf(sessionId), { recursive: true, force: true });
  }

  // A browser waiting for the user (ask) goes last: closing it loses the page they were asked to act on.
  async closeLeastRecent() {
    const [oldest] = [...this.sessions.values()].sort((a, b) => Boolean(a.ask) - Boolean(b.ask) || a.lastActiveAtMs - b.lastActiveAtMs);
    if (oldest) await this.close(oldest.sessionId);
  }

  async sweep() {
    const limitMs = this.now() - IDLE_CLOSE_MS;
    for (const session of [...this.sessions.values()]) {
      if (!session.subscribers.size && !session.recording && !session.ask && session.lastActiveAtMs < limitMs) await this.close(session.sessionId);
    }
  }

  // Drops browsers of agents that no longer exist; their profile and recordings stay until the agent is deleted.
  // An empty or missing list means tmux could not be read, not that every agent is gone.
  async forget(liveSessionIds) {
    if (!liveSessionIds?.size) return;
    for (const id of [...this.sessions.keys()]) if (!liveSessionIds.has(id) && !this.sessions.get(id)?.ask) await this.close(id);
  }

  async shutdownBrowser() {
    const browser = this.browser;
    this.browser = null;
    if (browser?.close) await withDeadline(browser.close(), CLOSE_LIMIT_MS).catch(() => this.kill(browser));
  }

  async closeAll() {
    clearInterval(this.sweeper);
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)));
    await this.shutdownBrowser();
  }

  listRecordings(sessionId) {
    return listRecordings(this.recordingsDirOf(sessionId));
  }

  readRecording(sessionId, recordingId) {
    return readRecording(this.recordingsDirOf(sessionId), recordingId);
  }

  async recordingFile(sessionId, recordingId, kind, index) {
    const dir = this.recordingsDirOf(sessionId);
    const filePath = kind === "video" ? recordingVideoPath(dir, recordingId) : recordingFramePath(dir, recordingId, index);
    if (!filePath) return null;
    return (await fs.stat(filePath).catch(() => null))?.isFile() ? filePath : null;
  }
}
