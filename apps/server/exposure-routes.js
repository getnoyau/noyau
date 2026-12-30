// SPDX-License-Identifier: AGPL-3.0-only
// Outside access routes: public probe (HTTP + WebSocket) and admin flow (mode, check).
import { guardSocket } from "./websocket-guards.js";
import fs from "node:fs/promises";
import { LAN_HOST, forgetHostMigration, hostFromMigration, listensOnLan, readServerConfig, resolveServerConfig, writeServerConfig } from "./server-config.js";
import { parseHostList } from "./host-guard.js";
import { EXPOSURE_MODES, PROBE_COOKIE, PROBE_PATH, checkAccess, exposureCommands, nativeUrlProblem, phoneUrl, proxiedMode, securityAudit, tailscaleServeStatus, vpnAddresses } from "./exposure.js";

/** What the probe saw: used to check that the proxy forwards protocol, host and visitor address. */
function probeView(request, instanceId) {
  return {
    instance: instanceId,
    seen: {
      secure: Boolean(request.secure),
      protocol: request.protocol,
      host: request.host || request.headers.host || "",
      forwarded: Boolean(request.headers["x-forwarded-for"]),
      ip: request.ip || request.socket.remoteAddress || "",
    },
  };
}

export function registerExposureProbe(app, { instanceId, isAllowed = () => true }) {
  app.get(PROBE_PATH, (request, response) => {
    if (!isAllowed(request)) return response.set("Cache-Control", "no-store").json({ ok: true });
    // Same attributes as the session cookie: the check sees whether it crosses the proxy intact.
    response.set("Cache-Control", "no-store").set("Set-Cookie", `${PROBE_COOKIE}=1; HttpOnly; SameSite=Strict; Path=/; Max-Age=60; Secure`).json(probeView(request, instanceId));
  });
}

/** Listening address now and after the next restart; `lan` false means only this machine reaches Noyau. */
export async function listenState({ dataDir, running, env = process.env }) {
  const next = resolveServerConfig({ file: await readServerConfig(dataDir), env });
  return { host: next.host, lan: listensOnLan(running.host), nextLan: listensOnLan(next.host), lockedByEnv: String(next.source.host).startsWith("env:"), restartRequired: next.host !== running.host, restartCommand: "noyau service restart" };
}

/** Opens Noyau to the local network (0.0.0.0) or back to this machine only; refused when an environment variable fixes it. */
async function setListenLan({ dataDir, running, env = process.env, lan }) {
  const state = await listenState({ dataDir, running, env });
  if (state.lockedByEnv) throw Object.assign(new Error("The listening address is set by an environment variable (NOYAU_HOST or HOST). Change that variable to update this setting."), { status: 409 });
  await writeServerConfig(dataDir, { host: lan ? LAN_HOST : "127.0.0.1" });
  await forgetHostMigration(dataDir);
  return listenState({ dataDir, running, env });
}

/** Probe WebSocket: replies with the instance id then closes. */
export function probeSocket(websocketServer, request, socket, head, instanceId) {
  websocketServer.handleUpgrade(request, socket, head, (websocket) => {
    guardSocket(websocket, "probe");
    websocket.send(JSON.stringify(instanceId ? { instance: instanceId } : { ok: true }));
    setTimeout(() => websocket.close(1000), 50);
  });
}

export function registerExposureRoutes(app, { isAdmin, dataDir, running, instanceId, remote, lan, security, run, tailscaleBin = null, env = process.env, check = checkAccess, localCa = null, probeKey = () => null, onSaved = async () => {}, automaticHosts = () => [] }) {
  const guard = (request, response) => {
    if (isAdmin(request)) return true;
    response.status(403).json({ error: "Administrators only." });
    return false;
  };
  const effective = async () => resolveServerConfig({ file: await readServerConfig(dataDir), env });
  const view = async (domain = "") => {
    const next = await effective();
    const [remoteState, lanList, facts] = await Promise.all([remote(), Promise.resolve(lan()), security()]);
    const serve = await tailscaleServeStatus({ bin: tailscaleBin ? await tailscaleBin() : null, run, ports: [next.httpsPort, next.port] });
    const vpn = vpnAddresses();
    const phone = phoneUrl({ config: next, lan: lanList, securePort: next.behindProxy ? null : next.httpsPort, vpn: [...(remoteState.tailscale?.ips || []).filter((ip) => !ip.includes(":")), ...vpn.map((item) => item.address)], serveUrl: serve.url });
    return {
      mode: next.exposure,
      config: { port: next.port, httpsPort: next.httpsPort, host: next.host, behindProxy: next.behindProxy, publicUrl: next.publicUrl, trustProxy: next.trustProxy, tlsCert: next.tlsCert, tlsKey: next.tlsKey },
      lockedByEnv: Object.keys(next.source).filter((key) => String(next.source[key]).startsWith("env:")),
      restartRequired: ["port", "httpsPort", "host", "behindProxy", "publicUrl", "trustProxy", "tlsCert", "tlsKey"].some((key) => next[key] !== running[key]),
      restartCommand: "noyau service restart",
      lan: lanList,
      vpn: { addresses: vpn, tailscale: { ...remoteState.tailscale, serve }, wireguard: remoteState.wireguard },
      tunnel: remoteState.cloudflare,
      phone: { url: phone, nativeProblem: nativeUrlProblem(phone) },
      commands: exposureCommands({ config: next, domain }),
      listen: await listenState({ dataDir, running, env }),
      hosts: { extra: next.allowedHosts, automatic: automaticHosts(), lockedByEnv: String(next.source.allowedHosts).startsWith("env:") },
      security: securityAudit({ mode: next.exposure, config: next, ...facts }),
    };
  };

  app.get("/api/exposure", async (request, response, next) => {
    if (!guard(request, response)) return;
    try { response.set("Cache-Control", "no-store").json(await view(String(request.query.domain || "").replace(/[^a-zA-Z0-9.-]/g, "").slice(0, 200))); } catch (error) { next(error); }
  });

  // Choosing a mode writes the matching settings: the tunnel and the proxy put Noyau on HTTP behind them.
  app.put("/api/exposure", async (request, response, next) => {
    if (!guard(request, response)) return;
    try {
      const body = request.body || {};
      if (!EXPOSURE_MODES.includes(body.mode)) return response.status(400).json({ error: `Unknown mode (options: ${EXPOSURE_MODES.join(", ")}).` });
      const changes = { exposure: body.mode, behindProxy: proxiedMode(body.mode) };
      const before = await effective();
      // A proxy or tunnel is the only way in: the 0.0.0.0 kept by the upgrade goes back to the loopback default it had behind a proxy.
      if (changes.behindProxy && await hostFromMigration(dataDir)) { changes.host = null; await forgetHostMigration(dataDir); }
      // Picking a reachable mode is the admin opening Noyau, as the former 0.0.0.0 default did; a host chosen in server.json stays.
      if (!changes.behindProxy && body.mode !== before.exposure && before.source.host === "default" && !listensOnLan(before.host)) changes.host = LAN_HOST;
      if (Object.hasOwn(body, "publicUrl")) changes.publicUrl = body.publicUrl || null;
      if (body.mode === "local") changes.publicUrl = null;
      if (body.mode === "direct") {
        if (Object.hasOwn(body, "tlsCert")) changes.tlsCert = body.tlsCert || null;
        if (Object.hasOwn(body, "tlsKey")) changes.tlsKey = body.tlsKey || null;
        for (const key of ["tlsCert", "tlsKey"]) if (changes[key]) await fs.access(changes[key]).catch(() => { throw Object.assign(new Error(`${key}: file not found or unreadable (${changes[key]}).`), { status: 400 }); });
      } else { changes.tlsCert = null; changes.tlsKey = null; }
      if (["tunnel", "proxy", "direct"].includes(body.mode) && !changes.publicUrl && !(await effective()).publicUrl) return response.status(400).json({ error: "Enter the public URL (e.g. https://noyau.example.com).", field: "publicUrl" });
      await writeServerConfig(dataDir, changes);
      await onSaved();
      response.json(await view());
    } catch (error) {
      if (error.status === 400 || error.code === "INVALID_SERVER_SETTING") return response.status(400).json({ error: error.message });
      next(error);
    }
  });

  // Accepted names (anti DNS rebinding): in addition to IP addresses, localhost, the machine name, *.ts.net and the public URL.
  app.put("/api/exposure/hosts", async (request, response, next) => {
    if (!guard(request, response)) return;
    try {
      await writeServerConfig(dataDir, { allowedHosts: parseHostList(request.body?.allowedHosts ?? []) });
      await onSaved();
      response.json(await view());
    } catch (error) {
      if (error.code === "INVALID_ALLOWED_HOST") return response.status(400).json({ error: error.message, field: "allowedHosts" });
      next(error);
    }
  });

  app.put("/api/exposure/listen", async (request, response, next) => {
    if (!guard(request, response)) return;
    if (typeof request.body?.lan !== "boolean") return response.status(400).json({ error: "lan: expected true or false." });
    try {
      await setListenLan({ dataDir, running, env, lan: request.body.lan });
      await onSaved();
      response.json(await view());
    } catch (error) {
      if (error.status === 409) return response.status(409).json({ error: error.message });
      next(error);
    }
  });

  app.post("/api/exposure/check", async (request, response, next) => {
    if (!guard(request, response)) return;
    try {
      const url = String(request.body?.url || "").trim() || (await view()).phone.url;
      // The check targets the running server: its settings, not those awaiting a restart.
      response.set("Cache-Control", "no-store").json(await check(url, { instanceId, mode: running.exposure, behindProxy: running.behindProxy, localCa: localCa ? await localCa() : null, probeKey: probeKey() }));
    } catch (error) { next(error); }
  });
}
