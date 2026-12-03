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
  { id: "local", title: "Réseau local uniquement", pitch: "Aucun accès hors de chez toi : téléphone et ordinateurs sur le même Wi-Fi." },
  { id: "vpn", title: "VPN (Tailscale, WireGuard, ZeroTier…)", pitch: "Accessible partout, mais seulement à tes appareils. Aucun port ouvert avec Tailscale.", badge: "Recommandé" },
  { id: "tunnel", title: "Tunnel sans ouvrir de port", pitch: "Une adresse web publique via Cloudflare Tunnel. Aucun port ouvert sur ta box ; le trafic passe par Cloudflare." },
  { id: "public", title: "Exposition directe", pitch: "Ton domaine pointe vers cette machine : reverse proxy (Caddy, Nginx) ou HTTPS intégré avec Let's Encrypt." },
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
  return <div className={`xp-copy${block ? " block" : ""}`}>{block ? <pre>{children}</pre> : <code>{children}</code>}<button type="button" className={state} onClick={copy}>{state === "copied" ? tr("Copié") : state === "failed" ? tr("Copie refusée") : tr("Copier")}</button></div>;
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
  return <div className="xp-qr" role="img" aria-label={tr("QR code vers {0}", value)} dangerouslySetInnerHTML={{ __html: svg }} />;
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
      {tailscale.connected ? <Chip level="ok">{tr("Tailscale connecté")}{tailscale.name ? ` · ${tailscale.name}` : ""}</Chip> : tailscale.installed ? <Chip level="warn">{tr("Tailscale installé, non connecté")}</Chip> : <Chip>{tr("Tailscale non installé")}</Chip>}
      {serve.serving && <Chip level="ok">{tr("HTTPS du tailnet actif")}</Chip>}
      {wireguard.interfaceUp ? <Chip level="ok">{tr("Interface WireGuard active")}</Chip> : wireguard.installed && <Chip level="warn">{tr("WireGuard installé, aucune interface active")}</Chip>}
      {addresses.map((item) => <Chip key={item.address} level="ok">{VPN_LABELS[item.kind] || "VPN"} · {item.address}</Chip>)}
    </div>
    <h4>Tailscale</h4>
    <ol className="xp-steps">
      {!tailscale.installed && <Step text={tr("Installer sur cette machine :")} command="curl -fsSL https://tailscale.com/install.sh | sh" />}
      {!tailscale.connected && <Step text={tr("Se connecter :")} command={view.commands.tailscaleUp} />}
      <Step text={tr("Installer l'app Tailscale sur le téléphone, avec le même compte.")} />
      <Step text={tailscale.https || serve.serving
        ? tr("HTTPS avec un vrai certificat, sans rien installer sur le téléphone (tailscale serve) :")
        : tr("Pour un vrai certificat : active HTTPS dans la console Tailscale (DNS > HTTPS Certificates), puis :")} command={view.commands.tailscaleServe} />
      {serve.serving && <Step text={tr("Adresse du tailnet, valable sur tous tes appareils :")} command={serve.url} />}
      {!serve.serving && <Step text={tr("Sans tailscale serve, ouvre l'adresse 100.x de cette machine sur le port {0} et installe le certificat local.", port)} />}
    </ol>
    <h4>WireGuard</h4>
    <ol className="xp-steps">
      <Step text={tr("Le plus simple : active le serveur WireGuard de ta box (Freebox, Livebox, Bbox, routeur) et crée un profil par appareil. Sinon, installe-le sur cette machine et ouvre seulement le port UDP 51820.")} />
      <Step text={tr("Tunnel actif sur le téléphone, ouvre Noyau à son adresse locale ou VPN, port {0}.", port)} />
    </ol>
    <h4>{tr("Autre VPN")}</h4>
    <ol className="xp-steps">
      <Step text={tr("ZeroTier, NetBird, Headscale, Nebula, OpenVPN, VPN de la box ou d'entreprise : connecte cette machine et le téléphone au même réseau, puis ouvre Noyau à l'adresse VPN de cette machine, port {0}.", port)} />
      <Step text={tr("Noyau détecte l'adresse et l'ajoute à son certificat local en quelques minutes : installe une fois ce certificat sur le téléphone.")} />
    </ol>
  </>;
}

function TunnelDetails({ view }) {
  return <>
    <div className="xp-states">
      {view.tunnel?.running ? <Chip level="ok">{tr("cloudflared en cours")}</Chip> : view.tunnel?.installed ? <Chip level="warn">{tr("cloudflared installé, arrêté")}</Chip> : <Chip>{tr("cloudflared non installé")}</Chip>}
    </div>
    <ol className="xp-steps">
      <Step text={tr("Essai immédiat, sans compte : une adresse aléatoire en trycloudflare.com (elle change à chaque lancement).")} command={view.commands.cloudflaredQuick} />
      <Step text={tr("Adresse fixe sur ton domaine (compte Cloudflare gratuit) :")} command={view.commands.cloudflaredNamed.join("\n")} block />
      <Step text={tr("Pour qu'il tourne en permanence :")} command="sudo cloudflared service install" />
      <Step text={tr("Conseillé : protège le sous-domaine par Cloudflare Access (Zero Trust > Access > Applications), connexion par e-mail avant même d'atteindre Noyau.")} />
    </ol>
  </>;
}

function PublicDetails({ view, mode, onMode, form, setForm }) {
  return <>
    <div className="xp-switch" role="radiogroup" aria-label={tr("Qui porte le HTTPS ?")}>
      <button type="button" role="radio" aria-checked={mode === "proxy"} className={mode === "proxy" ? "on" : ""} onClick={() => onMode("proxy")}>{tr("Reverse proxy (Caddy, Nginx)")}</button>
      <button type="button" role="radio" aria-checked={mode === "direct"} className={mode === "direct" ? "on" : ""} onClick={() => onMode("direct")}>{tr("HTTPS intégré à Noyau")}</button>
    </div>
    {mode === "proxy" ? <ol className="xp-steps">
      <Step text={tr("Fais pointer ton domaine (enregistrement A/AAAA) vers cette machine et ouvre les ports 80 et 443 de la box.")} />
      <Step text={tr("Caddy obtient et renouvelle seul le certificat Let's Encrypt. Caddyfile :")} command={view.commands.caddy} block />
      <Step text={tr("Ou Nginx (WebSocket des terminaux comprise) :")} command={view.commands.nginx} block />
      <Step text={tr("Certificat Let's Encrypt pour Nginx :")} command={view.commands.certbotNginx} />
      <Step text={tr("Noyau écoute alors sur 127.0.0.1 : seul le proxy l'atteint. Proxy sur une autre machine ou dans Docker : ajoute son adresse aux proxys de confiance (Réglages > Serveur).")} />
    </ol> : <ol className="xp-steps">
      <Step text={tr("Fais pointer ton domaine vers cette machine et redirige le port 443 de la box vers le port {0} de Noyau.", view.config.port)} />
      <Step text={tr("Obtenir le certificat Let's Encrypt (port 80 ouvert le temps de la demande) :")} command={view.commands.certbotStandalone} />
      <Step text={tr("Le rendre lisible par Noyau et l'enregistrer :")} command={view.commands.directCert.join("\n")} block />
      <Step text={tr("Renouvellement : relance ces copies après « certbot renew » (crochet --deploy-hook), puis redémarre Noyau.")} />
      <li className="xp-fields">
        <label><span>{tr("Certificat (fullchain.pem)")}</span><input value={form.tlsCert} onChange={(event) => setForm({ ...form, tlsCert: event.target.value })} placeholder="/home/…/.noyau/data/certs/fullchain.pem" spellCheck={false} /></label>
        <label><span>{tr("Clé privée (privkey.pem)")}</span><input value={form.tlsKey} onChange={(event) => setForm({ ...form, tlsKey: event.target.value })} placeholder="/home/…/.noyau/data/certs/privkey.pem" spellCheck={false} /></label>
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
    catch (err) { setError(err.message || tr("Enregistrement impossible.")); }
    finally { setBusy(false); }
  };
  const add = (event) => {
    event.preventDefault();
    const name = draft.trim().toLowerCase();
    if (name && !extra.includes(name)) save([...extra, name]);
  };
  return <section className="xp-hosts" aria-label={tr("Noms acceptés")}>
    <h4>{tr("Noms acceptés")}</h4>
    <p className="xp-note">{tr("Noyau ne répond qu'aux adresses qu'il connaît : une page piégée ne peut pas le joindre en détournant un nom de domaine (DNS rebinding). Toujours acceptés : les adresses IP, {0} et l'URL publique.", (hosts.automatic || []).join(", "))}</p>
    {extra.length > 0 && <ul className="xp-host-list">{extra.map((name) => <li key={name}>
      <code>{name}</code>
      {!hosts.lockedByEnv && <button type="button" className="ghost xp-secondary" disabled={busy} aria-label={tr("Retirer {0}", name)} onClick={() => save(extra.filter((item) => item !== name))}>{tr("Retirer")}</button>}
    </li>)}</ul>}
    {hosts.lockedByEnv ? <p className="xp-note">{tr("Fixé par une variable d'environnement : modifie-la pour changer ce réglage.")}</p>
      : <form className="xp-check-row" onSubmit={add}>
        <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="noyau.maison.example, *.example.com" spellCheck={false} autoCapitalize="none" aria-label={tr("Nom à accepter")} />
        <button type="submit" className="xp-secondary" disabled={busy || !draft.trim()}>{busy ? tr("Enregistrement…") : tr("Ajouter")}</button>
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
    catch (err) { setError(err.message || tr("Enregistrement impossible.")); }
    finally { setBusy(false); }
  };
  return <div className={`xp-listen${listen.nextLan ? " open" : ""}`} data-testid="xp-listen">
    <p className="xp-note">{listen.nextLan ? tr("Noyau écoute sur le réseau : appareils du Wi-Fi et VPN peuvent le joindre.") : tr("Noyau n'écoute que cet ordinateur : téléphone, autres ordinateurs et VPN ne peuvent pas le joindre.")}</p>
    {listen.lockedByEnv ? <p className="xp-note">{tr("Fixé par une variable d'environnement : modifie-la pour changer ce réglage.")}</p>
      : listen.nextLan ? <button key="close" type="button" className="ghost xp-secondary" disabled={busy} onClick={() => save(false)}>{tr("Limiter à cet ordinateur")}</button>
        : <button key="open" type="button" className="xp-primary nyadm-primary" disabled={busy} onClick={() => save(true)}>{busy ? tr("Enregistrement…") : tr("Ouvrir au réseau local")}</button>}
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
    catch (err) { setError(err.message || tr("Enregistrement impossible.")); }
    finally { setBusy(""); }
  };
  const row = (key, title, note) => <li>
    <span><b>{title}</b><small>{note}</small></span>
    <button type="button" role="switch" aria-checked={state[key]} aria-label={title} disabled={Boolean(busy)} className={`ny-switch${state[key] ? " on" : ""}`} onClick={() => save(key, !state[key])}><span aria-hidden="true" /></button>
  </li>;
  return <section className="xp-hosts xp-wifi" aria-label={tr("Téléphones sur le Wi-Fi")}>
    <h4>{tr("Téléphones sur le Wi-Fi")}</h4>
    <p className="xp-note">{state.lan ? (state.announcing ? tr("Annoncé sur le réseau local : l'application trouve cet ordinateur sans QR code.") : tr("Pas annoncé sur le réseau local pour l'instant.")) : tr("Le serveur n'écoute que cette machine : rien n'est annoncé sur le Wi-Fi.")}</p>
    <ul className="xp-wifi-list">
      {row("visible", tr("Visible sur le Wi-Fi"), tr("Annonce Bonjour (_noyau._tcp) : nom de la machine et port, aucun secret."))}
      {row("pairing", tr("Connexion d'un téléphone par code"), tr("Chaque compte ouvre une fenêtre de 2 minutes dans ses réglages, compare un code à 6 chiffres et autorise."))}
    </ul>
    {error && <p className="xp-error" role="alert">{error}</p>}
  </section>;
}

export function CheckList({ result }) {
  return <div className={`xp-result ${result.ok ? "ok" : "bad"}`} role="status">
    <strong>{result.ok ? tr("Accès opérationnel depuis {0}", result.url) : tr("Accès incomplet depuis {0}", result.url)}</strong>
    <ul>{result.checks.map((check) => <li key={check.id} className={String(check.ok)}><span aria-hidden="true">{CHECK_MARK[String(check.ok)]}</span><b>{tr(check.label)}</b><small>{check.detail}</small></li>)}</ul>
  </div>;
}

export default function ExposurePanel({ api, onApplied = null, fallback = null }) {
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
  useEffect(() => { api("/api/exposure").then(adopt, (err) => { if (err.status === 403 || err.status === 404) setDenied(true); setError(err.message || tr("Accès extérieur indisponible.")); }); }, []);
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
    catch (err) { setError(err.message || tr("Enregistrement impossible.")); }
    finally { setBusy(""); }
  };
  const check = async () => {
    setBusy("check"); setError(""); setResult(null);
    try { setResult(await api("/api/exposure/check", { method: "POST", body: JSON.stringify({ url: checkUrl }) })); }
    catch (err) { setError(err.message || tr("Vérification impossible.")); }
    finally { setBusy(""); }
  };
  const choose = (id) => { setResult(null); setError(""); setMode(id === "public" ? (cardOf(view.mode) === "public" ? view.mode : "proxy") : id); };

  return <div className="xp">
    <div className="xp-cards" role="radiogroup" aria-label={tr("Mode d'accès")}>
      {CARDS.map((item) => (
        <button type="button" key={item.id} role="radio" aria-checked={card === item.id} className={`xp-card${card === item.id ? " on" : ""}`} onClick={() => choose(item.id)}>
          <span className="xp-card-head"><strong>{tr(item.title)}</strong><span className="xp-radio" aria-hidden="true" /></span>
          <small>{tr(item.pitch)}</small>
          {(item.badge || cardOf(view.mode) === item.id) && <span className="xp-card-tags">{item.badge && <em>{tr(item.badge)}</em>}{cardOf(view.mode) === item.id && <Chip level="ok">{tr("Actif")}</Chip>}</span>}
        </button>
      ))}
    </div>

    <section className="xp-detail">
      {card === "local" && <h4>{tr("Réseau local")}</h4>}
      {card === "local" && <ol className="xp-steps">
        <Step text={view.lan.length ? tr("Sur le même Wi-Fi, ouvre cette adresse :") : tr("Aucune adresse réseau local détectée.")} command={view.lan.length ? `https://${view.lan[0]}:${view.config.httpsPort}` : null} />
        <Step text={tr("Première fois sur un appareil : installe le certificat local depuis /noyau-ca.cer, ou accepte l'avertissement du navigateur.")} />
      </ol>}
      {(card === "local" || card === "vpn") && view.listen && <ListenControl listen={view.listen} api={api} onSaved={(data) => adopt(data, { keepMode: true })} />}
      {card === "vpn" && <VpnDetails view={view} />}
      {card === "tunnel" && <TunnelDetails view={view} />}
      {card === "public" && <PublicDetails view={view} mode={mode} onMode={setMode} form={form} setForm={setForm} />}

      {needsUrl && <label className="xp-url">
        <span><strong>{tr("URL publique")}</strong><small>{locked.has("publicUrl") ? tr("Fixé par une variable d'environnement : modifie-la pour changer ce réglage.") : tr("Adresse que les appareils ouvrent, en https://, sans chemin.")}</small></span>
        <input type="url" value={form.publicUrl} disabled={locked.has("publicUrl")} placeholder="https://noyau.example.com" spellCheck={false} onChange={(event) => setForm({ ...form, publicUrl: event.target.value })} onBlur={refreshCommands} />
      </label>}
      <div className="xp-actions">
        {changed && <button type="button" className="xp-primary nyadm-primary" onClick={apply} disabled={Boolean(busy)}>{busy === "apply" ? tr("Enregistrement…") : tr("Utiliser ce mode")}</button>}
        {view.restartRequired && <span className="xp-note" role="status">{tr("Enregistré. Redémarre Noyau pour appliquer :")} <code>{view.restartCommand}</code></span>}
      </div>
    </section>

    {view.mode === mode && <section className="xp-security" aria-label={tr("Sécurité")}>
      <h4>{tr("Sécurité")}</h4>
      <ul>{view.security.map((item) => <li key={item.id} className={item.level}><span aria-hidden="true">{LEVEL_MARK[item.level]}</span><div>{tr(item.text)}{item.fix && <small>{tr(item.fix)}</small>}</div></li>)}</ul>
    </section>}

    {view.hosts && <AcceptedHosts hosts={view.hosts} api={api} onSaved={(data) => adopt(data, { keepMode: true })} />}
    <WifiPairingSettings api={api} />

    <section className="xp-check">
      <h4>{tr("Vérifier l'accès")}</h4>
      <p className="xp-note">{tr("Noyau appelle cette adresse comme le ferait le téléphone : accès, certificat, cookies Secure, en-têtes du proxy et WebSocket des terminaux.")}</p>
      <div className="xp-check-row">
        <input type="url" value={checkUrl} onChange={(event) => setCheckUrl(event.target.value)} spellCheck={false} aria-label={tr("Adresse à vérifier")} />
        <button type="button" className="xp-secondary" onClick={check} disabled={Boolean(busy) || !checkUrl}>{busy === "check" ? tr("Vérification…") : tr("Vérifier l'accès")}</button>
      </div>
      {view.restartRequired && <p className="xp-note">{tr("La vérification porte sur le serveur en cours : redémarre d'abord Noyau pour tester le nouveau mode.")}</p>}
      {result && <CheckList result={result} />}
    </section>

    <section className="xp-phone">
      <PhoneQr value={view.phone.url} />
      <div className="xp-phone-body">
        <h4>{tr("Téléphone et application")}</h4>
        <Copy>{view.phone.url}</Copy>
        <small className="xp-note">{view.phone.nativeProblem ? tr(view.phone.nativeProblem) : tr("Scanne pour ouvrir Noyau dans le navigateur, ou saisis cette adresse dans l'application Android / iPhone (écran « Serveur »).")}</small>
        <button type="button" className="ghost xp-secondary" onClick={() => window.dispatchEvent(new Event("noyau:open-install"))}>{tr("Télécharger l'application Android / iPhone")}</button>
      </div>
    </section>
    {error && <p className="xp-error" role="alert">{error}</p>}
  </div>;
}
