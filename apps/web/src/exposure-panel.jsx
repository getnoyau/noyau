// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { useCachedSync } from "./admin/admin-cache.js";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import qrcode from "qrcode-generator";
import { writeClipboard } from "./copy-text.js";
import { tr } from "./i18n.js";
import "./exposure-panel.css";

// Accès depuis l'extérieur (administrateur) : 4 modes, commandes prêtes à copier, vérification réelle, sécurité, QR du téléphone.
const CARDS = [
  { id: "local", title: "Local network only", pitch: "Same Wi-Fi only." },
  { id: "vpn", title: "VPN (Tailscale, WireGuard, ZeroTier…)", pitch: "Anywhere, for your devices only.", badge: "Recommended" },
  { id: "tunnel", title: "Tunnel without opening a port", pitch: "Public address via Cloudflare, no open port." },
  { id: "public", title: "Direct exposure", pitch: "Your domain points to this machine." },
];
const cardOf = (mode) => (mode === "proxy" || mode === "direct" ? "public" : mode || "local");
const LEVEL_MARK = { ok: "✓", warn: "!", danger: "✕" };
const CHECK_MARK = { true: "✓", false: "✕", null: "!" };

export function Copy({ children, block = false }) {
  const [state, setState] = useState("");
  const copy = async () => {
    const done = await writeClipboard(String(children)).catch(() => false);
    setState(done ? "copied" : "failed");
    setTimeout(() => setState(""), 2000);
  };
  return <div className={`xp-copy${block ? " block" : ""}`}>{block ? <pre>{children}</pre> : <code>{children}</code>}<button type="button" className={state} onClick={copy}>{state === "copied" ? tr("common.copied") : state === "failed" ? tr("common.copyRefused") : tr("common.copy")}</button></div>;
}

export function PhoneQr({ value }) {
  const svg = useMemo(() => {
    if (!value) return "";
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [value]);
  if (!svg) return null;
  return <div className="xp-qr" role="img" aria-label={tr("common.qrCode", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
}

const Chip = ({ level = "", children }) => <span className={`xp-chip ${level}`}>{children}</span>;
const Step = ({ text, command, block }) => <li><span>{text}</span>{command && <Copy block={block}>{command}</Copy>}</li>;
const hostOf = (url) => { try { return new URL(url).host; } catch { return ""; } };

const VPN_LABELS = { tailscale: "Tailscale", wireguard: "WireGuard", zerotier: "ZeroTier", netbird: "NetBird", nebula: "Nebula", openvpn: "OpenVPN" };

function VpnDetails({ view }) {
  const { tailscale = {}, wireguard = {}, addresses = [] } = view.vpn || {};
  const serve = tailscale.serve || {};
  const port = view.config.httpsPort;
  return <>
    <div className="xp-states">
      {tailscale.connected ? <Chip level="ok">{tr("exposure.tailscaleConnected")}{tailscale.name ? ` · ${tailscale.name}` : ""}</Chip> : tailscale.installed ? <Chip level="warn">{tr("exposure.tailscaleInstalledNotConnected")}</Chip> : <Chip>{tr("exposure.tailscaleNotInstalled")}</Chip>}
      {serve.serving && <Chip level="ok">{tr("exposure.tailnetHttpsActive")}</Chip>}
      {wireguard.interfaceUp ? <Chip level="ok">{tr("exposure.wireguardInterfaceActive")}</Chip> : wireguard.installed && <Chip level="warn">{tr("exposure.wireguardInstalledNoActiveInterface")}</Chip>}
      {addresses.map((item) => <Chip key={item.address} level="ok">{VPN_LABELS[item.kind] || "VPN"} · {item.address}</Chip>)}
    </div>
    <h4>Tailscale</h4>
    <ol className="xp-steps">
      {!tailscale.installed && <Step text={tr("exposure.installMachine")} command="curl -fsSL https://tailscale.com/install.sh | sh" />}
      {!tailscale.connected && <Step text={tr("exposure.sign")} command={view.commands.tailscaleUp} />}
      <Step text={tr("exposure.tailscaleAppPhoneSameAccount")} />
      <Step text={tailscale.https || serve.serving
        ? tr("exposure.httpsRealCertificate")
        : tr("exposure.httpsEnabledTailscaleConsole")} command={view.commands.tailscaleServe} />
      {serve.serving && <Step text={tr("exposure.tailnetAddressValidAllDevices")} command={serve.url} />}
      {!serve.serving && <Step text={tr("exposure.otherwise100XAddressPort", port)} />}
    </ol>
    <h4>WireGuard</h4>
    <ol className="xp-steps">
      <Step text={tr("exposure.turnRoutersWireguardServerOne")} />
      <Step text={tr("exposure.thenOpenNoyauVpnAddress", port)} />
    </ol>
    <h4>{tr("exposure.otherVpn")}</h4>
    <ol className="xp-steps">
      <Step text={tr("exposure.sameVpnMachinePhonePort", port)} />
      <Step text={tr("exposure.installLocalCertificatePhoneOnce")} />
    </ol>
  </>;
}

function TunnelDetails({ view }) {
  return <>
    <div className="xp-states">
      {view.tunnel?.running ? <Chip level="ok">{tr("exposure.cloudflaredRunning")}</Chip> : view.tunnel?.installed ? <Chip level="warn">{tr("exposure.cloudflaredInstalledStopped")}</Chip> : <Chip>{tr("exposure.cloudflaredNotInstalled")}</Chip>}
    </div>
    <ol className="xp-steps">
      <Step text={tr("exposure.tryWithoutAccountRandomAddress")} command={view.commands.cloudflaredQuick} />
      <Step text={tr("exposure.fixedAddressDomain")} command={view.commands.cloudflaredNamed.join("\n")} block />
      <Step text={tr("exposure.keepRunningPermanently")} command="sudo cloudflared service install" />
      <Step text={tr("exposure.recommendedProtectSubdomainCloudflareAccess")} />
    </ol>
  </>;
}

function PublicDetails({ view, mode, onMode, form, setForm }) {
  return <>
    <div className="xp-switch" role="radiogroup" aria-label={tr("exposure.whoProvidesHttps")}>
      <button type="button" role="radio" aria-checked={mode === "proxy"} className={mode === "proxy" ? "on" : ""} onClick={() => onMode("proxy")}>{tr("exposure.reverseProxyCaddyNginx")}</button>
      <button type="button" role="radio" aria-checked={mode === "direct"} className={mode === "direct" ? "on" : ""} onClick={() => onMode("direct")}>{tr("exposure.noyausBuiltHttps")}</button>
    </div>
    {mode === "proxy" ? <ol className="xp-steps">
      <Step text={tr("exposure.domainMachinePorts80443")} />
      <Step text={tr("exposure.caddyfile")} command={view.commands.caddy} block />
      <Step text={tr("exposure.nginx")} command={view.commands.nginx} block />
      <Step text={tr("exposure.letsEncryptCertificateNginx")} command={view.commands.certbotNginx} />
      <Step text={tr("exposure.proxyElsewhereDockerAddTrusted")} />
    </ol> : <ol className="xp-steps">
      <Step text={tr("exposure.domainMachinePort443Forwarded", view.config.port)} />
      <Step text={tr("exposure.letsEncryptCertificate")} command={view.commands.certbotStandalone} />
      <Step text={tr("exposure.handNoyau")} command={view.commands.directCert.join("\n")} block />
      <Step text={tr("exposure.afterEachCertbotRenewCopy")} />
      <li className="xp-fields">
        <label><span>{tr("exposure.certificateFullchainPem")}</span><input value={form.tlsCert} onChange={(event) => setForm({ ...form, tlsCert: event.target.value })} placeholder="/home/…/.noyau/data/certs/fullchain.pem" spellCheck={false} /></label>
        <label><span>{tr("exposure.privateKeyPrivkeyPem")}</span><input value={form.tlsKey} onChange={(event) => setForm({ ...form, tlsKey: event.target.value })} placeholder="/home/…/.noyau/data/certs/privkey.pem" spellCheck={false} /></label>
      </li>
    </ol>}
  </>;
}

// Anti DNS rebinding : Noyau ne répond qu'aux noms qu'il connaît ; l'admin ajoute ici un nom maison (NAS, DNS local, proxy).
export function AcceptedHosts({ hosts, api, onSaved }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const extra = hosts.extra || [];
  const save = async (list) => {
    setBusy(true); setError("");
    try { onSaved(await api("/api/exposure/hosts", { method: "PUT", body: JSON.stringify({ allowedHosts: list }) })); setDraft(""); }
    catch (err) { setError(err.message || tr("common.couldNotSave")); }
    finally { setBusy(false); }
  };
  const add = (event) => {
    event.preventDefault();
    const name = draft.trim().toLowerCase();
    if (name && !extra.includes(name)) save([...extra, name]);
  };
  return <section className="xp-hosts" aria-label={tr("exposure.acceptedNames")}>
    <h4>{tr("exposure.acceptedNames")}</h4>
    <p className="xp-note">{tr("exposure.alwaysAcceptedIpAddressesPublic", (hosts.automatic || []).join(", "))}</p>
    {extra.length > 0 && <ul className="xp-host-list">{extra.map((name) => <li key={name}>
      <code>{name}</code>
      {!hosts.lockedByEnv && <button type="button" className="ghost xp-secondary" disabled={busy} aria-label={tr("common.remove2", name)} onClick={() => save(extra.filter((item) => item !== name))}>{tr("common.remove")}</button>}
    </li>)}</ul>}
    {hosts.lockedByEnv ? <p className="xp-note">{tr("common.setEnvironmentVariableChangeChange")}</p>
      : <form className="xp-check-row" onSubmit={add}>
        <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="noyau.maison.example, *.example.com" spellCheck={false} autoCapitalize="none" aria-label={tr("exposure.nameAccept")} />
        <button type="submit" className="xp-secondary" disabled={busy || !draft.trim()}>{busy ? tr("common.saving") : tr("common.add")}</button>
      </form>}
    {error && <p className="xp-error" role="alert">{error}</p>}
  </section>;
}

// Listening address: a new install answers this machine only until the admin opens it to the network.
export function ListenControl({ listen, api, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (lan) => {
    setBusy(true); setError("");
    try { onSaved(await api("/api/exposure/listen", { method: "PUT", body: JSON.stringify({ lan }) })); }
    catch (err) { setError(err.message || tr("common.couldNotSave")); }
    finally { setBusy(false); }
  };
  return <div className={`xp-listen${listen.nextLan ? " open" : ""}`} data-testid="xp-listen">
    <p className="xp-note">{listen.nextLan ? tr("exposure.noyauListensNetwork") : tr("exposure.noyauOnlyListensComputer")}</p>
    {listen.lockedByEnv ? <p className="xp-note">{tr("common.setEnvironmentVariableChangeChange")}</p>
      : listen.nextLan ? <button key="close" type="button" className="ghost xp-secondary" disabled={busy} onClick={() => save(false)}>{tr("exposure.limitComputer")}</button>
        : <button key="open" type="button" className="xp-primary nyadm-primary" disabled={busy} onClick={() => save(true)}>{busy ? tr("common.saving") : tr("common.openLocalNetwork")}</button>}
    {error && <p className="xp-error" role="alert">{error}</p>}
  </div>;
}

// Téléphone sur le même Wi-Fi : annonce Bonjour du serveur et connexion par code, coupables pour tous les comptes.
export function WifiPairingSettings({ api }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { api("/api/pairing/settings").then(setState, () => setState(null)); }, [api]);
  if (!state) return null;
  const save = async (key, value) => {
    setBusy(key); setError("");
    try { setState(await api("/api/pairing/settings", { method: "PUT", body: JSON.stringify({ [key]: value }) })); }
    catch (err) { setError(err.message || tr("common.couldNotSave")); }
    finally { setBusy(""); }
  };
  const row = (key, title, note) => <li>
    <span><b>{title}</b><small>{note}</small></span>
    <button type="button" role="switch" aria-checked={state[key]} aria-label={title} disabled={Boolean(busy)} className={`ny-switch${state[key] ? " on" : ""}`} onClick={() => save(key, !state[key])}><span aria-hidden="true" /></button>
  </li>;
  return <section className="xp-hosts xp-wifi" aria-label={tr("exposure.phonesWiFi")}>
    <h4>{tr("exposure.phonesWiFi")}</h4>
    <p className="xp-note">{state.lan ? (state.announcing ? tr("exposure.announcedWiFiAppFinds") : tr("exposure.notAnnouncedLocalNetworkRight")) : tr("exposure.serverOnlyListensMachineNothing")}</p>
    <ul className="xp-wifi-list">
      {row("visible", tr("exposure.visibleWiFi"), tr("exposure.namePortOnlyNoSecret"))}
      {row("pairing", tr("exposure.phonePairingCode"), tr("exposure.6DigitCode2Minute"))}
    </ul>
    {error && <p className="xp-error" role="alert">{error}</p>}
  </section>;
}

export function CheckList({ result }) {
  return <div className={`xp-result ${result.ok ? "ok" : "bad"}`} role="status">
    <strong>{result.ok ? tr("exposure.accessWorking", result.url) : tr("exposure.accessIncomplete", result.url)}</strong>
    <ul>{result.checks.map((check) => <li key={check.id} className={String(check.ok)}><span aria-hidden="true">{CHECK_MARK[String(check.ok)]}</span><b>{tr(check.label)}</b><small>{check.detail}</small></li>)}</ul>
  </div>;
}

// recommend=false: shown under Noyau Connect, which carries the only « Recommandé ».
export default function ExposurePanel({ api, onApplied = null, fallback = null, recommend = true }) {
  const [view, setView] = useState(null);
  const [mode, setMode] = useState("local");
  const [form, setForm] = useState({ publicUrl: "", tlsCert: "", tlsKey: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [checkUrl, setCheckUrl] = useState("");
  const [denied, setDenied] = useState(false);

  const adopt = (raw, { keepMode = false } = {}) => {
    // La démo et les vieux serveurs renvoient une réponse partielle : l'écran ne doit pas planter.
    const data = { ...raw, mode: raw?.mode || "local", lan: Array.isArray(raw?.lan) ? raw.lan : [], config: raw?.config || {}, phone: raw?.phone || {}, commands: raw?.commands || {}, security: Array.isArray(raw?.security) ? raw.security : [], vpn: raw?.vpn || {}, tunnel: raw?.tunnel || {} };
    setView(data);
    if (!keepMode) setMode(data.mode);
    setForm({ publicUrl: data.config.publicUrl || "", tlsCert: data.config.tlsCert || "", tlsKey: data.config.tlsKey || "" });
    setCheckUrl(data.phone.url || "");
  };
  useCachedSync("/api/exposure", (data, { initial }) => {
    const clean = view && mode === view.mode && form.publicUrl === (view.config.publicUrl || "") && form.tlsCert === (view.config.tlsCert || "") && form.tlsKey === (view.config.tlsKey || "");
    if (initial || clean) adopt(data);
  });
  useEffect(() => { api("/api/exposure").then(adopt, (err) => { if (err.status === 403 || err.status === 404) setDenied(true); setError(err.message || tr("exposure.remoteAccessSettingsUnavailable")); }); }, []);
  // Les commandes suivent le domaine saisi.
  const refreshCommands = async () => {
    const domain = hostOf(form.publicUrl).replace(/:\d+$/, "");
    if (!domain) return;
    try { const data = await api(`/api/exposure?domain=${encodeURIComponent(domain)}`); setView((current) => ({ ...current, commands: data.commands })); } catch { /* commandes génériques conservées */ }
  };

  // Assistant : sans la vue (non-admin, ancien serveur, échec), les options simples restent proposées.
  if (!view && (denied || error) && fallback) return fallback;
  if (!view) return <div className="xp">{error ? <p className="xp-note">{error}</p> : <><AdminSkeleton kind="cards" count={4} className="xp-cards-skeleton" /><AdminSkeleton kind="rows" count={3} className="nysk-panel" /></>}</div>;
  const card = cardOf(mode);
  const needsUrl = ["tunnel", "proxy", "direct"].includes(mode);
  const locked = new Set(view.lockedByEnv || []);
  const changed = mode !== view.mode || (needsUrl && form.publicUrl !== (view.config.publicUrl || "")) || (mode === "direct" && (form.tlsCert !== (view.config.tlsCert || "") || form.tlsKey !== (view.config.tlsKey || "")));

  const apply = async () => {
    setBusy("apply"); setError(""); setResult(null);
    const body = { mode, ...(needsUrl ? { publicUrl: form.publicUrl } : {}), ...(mode === "direct" ? { tlsCert: form.tlsCert, tlsKey: form.tlsKey } : {}) };
    try { const data = await api("/api/exposure", { method: "PUT", body: JSON.stringify(body) }); adopt(data); onApplied?.(data); }
    catch (err) { setError(err.message || tr("common.couldNotSave")); }
    finally { setBusy(""); }
  };
  const check = async () => {
    setBusy("check"); setError(""); setResult(null);
    try { setResult(await api("/api/exposure/check", { method: "POST", body: JSON.stringify({ url: checkUrl }) })); }
    catch (err) { setError(err.message || tr("exposure.checkFailedImpossible")); }
    finally { setBusy(""); }
  };
  const choose = (id) => { setResult(null); setError(""); setMode(id === "public" ? (cardOf(view.mode) === "public" ? view.mode : "proxy") : id); };

  return <div className="xp">
    <div className="xp-cards" role="radiogroup" aria-label={tr("exposure.accessMode")}>
      {CARDS.map((item) => (
        <button type="button" key={item.id} role="radio" aria-checked={card === item.id} className={`xp-card${card === item.id ? " on" : ""}`} onClick={() => choose(item.id)}>
          <span className="xp-card-head"><strong>{tr(item.title)}</strong><span className="xp-radio" aria-hidden="true" /></span>
          <small>{tr(item.pitch)}</small>
          {((recommend && item.badge) || cardOf(view.mode) === item.id) && <span className="xp-card-tags">{recommend && item.badge && <em>{tr(item.badge)}</em>}{cardOf(view.mode) === item.id && <Chip level="ok">{tr("common.active")}</Chip>}</span>}
        </button>
      ))}
    </div>

    <section className="xp-detail">
      {card === "local" && <h4>{tr("exposure.localNetwork")}</h4>}
      {card === "local" && <ol className="xp-steps">
        <Step text={view.lan.length ? tr("exposure.sameWiFiOpenAddress") : tr("exposure.noLocalNetworkAddressDetected")} command={view.lan.length ? `https://${view.lan[0]}:${view.config.httpsPort}` : null} />
        <Step text={tr("exposure.firstTimeInstallNoyauCa")} />
      </ol>}
      {(card === "local" || card === "vpn") && view.listen && <ListenControl listen={view.listen} api={api} onSaved={(data) => adopt(data, { keepMode: true })} />}
      {card === "vpn" && <VpnDetails view={view} />}
      {card === "tunnel" && <TunnelDetails view={view} />}
      {card === "public" && <PublicDetails view={view} mode={mode} onMode={setMode} form={form} setForm={setForm} />}

      {needsUrl && <label className="xp-url">
        <span><strong>{tr("common.publicUrl")}</strong><small>{locked.has("publicUrl") ? tr("common.setEnvironmentVariableChangeChange") : tr("exposure.httpsNoPath")}</small></span>
        <input type="url" value={form.publicUrl} disabled={locked.has("publicUrl")} placeholder="https://noyau.example.com" spellCheck={false} onChange={(event) => setForm({ ...form, publicUrl: event.target.value })} onBlur={refreshCommands} />
      </label>}
      <div className="xp-actions">
        {changed && <button type="button" className="xp-primary nyadm-primary" onClick={apply} disabled={Boolean(busy)}>{busy === "apply" ? tr("common.saving") : tr("exposure.useMode")}</button>}
        {view.restartRequired && <span className="xp-note" role="status">{tr("common.savedRestartNoyauApply")} <code>{view.restartCommand}</code></span>}
      </div>
    </section>

    {view.mode === mode && <section className="xp-security" aria-label={tr("common.security")}>
      <h4>{tr("common.security")}</h4>
      <ul>{view.security.map((item) => <li key={item.id} className={item.level}><span aria-hidden="true">{LEVEL_MARK[item.level]}</span><div>{tr(item.text)}{item.fix && <small>{tr(item.fix)}</small>}</div></li>)}</ul>
    </section>}

    {view.hosts && <AcceptedHosts hosts={view.hosts} api={api} onSaved={(data) => adopt(data, { keepMode: true })} />}
    <WifiPairingSettings api={api} />

    <section className="xp-check">
      <h4>{tr("exposure.checkAccess")}</h4>
      <p className="xp-note">{tr("exposure.testsAddressWayPhoneWould")}</p>
      <div className="xp-check-row">
        <input type="url" value={checkUrl} onChange={(event) => setCheckUrl(event.target.value)} spellCheck={false} aria-label={tr("exposure.addressCheck")} />
        <button type="button" className="xp-secondary" onClick={check} disabled={Boolean(busy) || !checkUrl}>{busy === "check" ? tr("common.verifying") : tr("exposure.checkAccess")}</button>
      </div>
      {view.restartRequired && <p className="xp-note">{tr("exposure.restartNoyauFirstTestNew")}</p>}
      {result && <CheckList result={result} />}
    </section>

    <section className="xp-phone">
      <PhoneQr value={view.phone.url} />
      <div className="xp-phone-body">
        <h4>{tr("exposure.phoneApp")}</h4>
        <Copy>{view.phone.url}</Copy>
        <small className="xp-note">{view.phone.nativeProblem ? tr(view.phone.nativeProblem) : tr("exposure.scanTypeApp")}</small>
        <button type="button" className="ghost xp-secondary" onClick={() => window.dispatchEvent(new Event("noyau:open-install"))}>{tr("common.downloadAndroidIphoneApp")}</button>
      </div>
    </section>
    {error && <p className="xp-error" role="alert">{error}</p>}
  </div>;
}
