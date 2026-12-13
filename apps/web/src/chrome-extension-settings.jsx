// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./api-access.css";
import "./chrome-extension-settings.css";
import { ChromeAgentsPanel } from "./chrome-agents.jsx";
import { tr, LOCALE } from "./i18n.js";

export const PRIVACY_URL = "https://getnoyau.com/docs/chrome-extension-privacy/";
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");

// The fragment never reaches a server: the extension reads the address and the code from it when pasted.
export const connectionLink = (origin, code) => `${origin}/#extension-pair=${code}`;

function useMinutesLeft(expiresAt) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / 60_000)) : 0;
}

function CopyButton({ text, label }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); }
  }
  return <button type="button" className="nya-ghost" onClick={copy}>{done ? tr("common.copied") : label}</button>;
}

const REQUESTS_POLL_MS = 5000;

// Browsers that asked for access from the extension: approve only the one showing the same code.
function AccessRequests({ api, onApproved }) {
  const [requests, setRequests] = useState([]);
  const [codes, setCodes] = useState({});
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setRequests((await api("/api/extension/pair-requests")).requests || []); } catch { /* the next poll retries */ }
  }, [api]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, REQUESTS_POLL_MS);
    return () => clearInterval(timer);
  }, [load]);
  async function answer(id, approve) {
    setError("");
    try {
      await api(`/api/extension/pair-requests/${encodeURIComponent(id)}${approve ? "/approve" : ""}`, { method: approve ? "POST" : "DELETE", ...(codes[id] ? { body: JSON.stringify({ code: codes[id] }) } : {}) });
      if (approve) onApproved();
    } catch (failure) { setError(failure.message); }
    await load();
  }
  if (!requests.length && !error) return null;
  return (
    <div className="nyce-requests" data-testid="chrome-extension-requests">
      {error && <p className="nya-error" role="alert">{error}</p>}
      {requests.map((request) => (
        <article key={request.id} className="nya-reveal nyce-request" role="status">
          <div className="nyce-request-text">
            <strong>{tr("chromeExtension.requestTitle", request.name)}</strong>
            <small>{tr(request.code ? "chromeExtension.requestHint" : "chromeExtension.typeCodeHint")}</small>
          </div>
          {request.code
            ? <code className="nyce-code" data-testid="chrome-extension-request-code">{request.code}</code>
            : <input className="nyce-code-input" aria-label={tr("chromeExtension.typeCode")} placeholder="XXX-XXX" autoComplete="off" spellCheck="false" maxLength={9} value={codes[request.id] || ""} onChange={(event) => setCodes({ ...codes, [request.id]: event.target.value })} data-testid="chrome-extension-request-input" />}
          <div className="nya-actions">
            {request.code && <button type="button" className="nya-ghost" onClick={() => answer(request.id, false)}>{tr("chromeExtension.refuse")}</button>}
            <button type="button" className="nya-primary" disabled={!request.code && !codes[request.id]?.trim()} onClick={() => answer(request.id, true)} data-testid="chrome-extension-approve">{tr("chromeExtension.approve")}</button>
          </div>
        </article>
      ))}
    </div>
  );
}

export default function ChromeExtensionSettings({ api }) {
  const [browsers, setBrowsers] = useState([]);
  const [pairing, setPairing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const minutesLeft = useMinutesLeft(pairing?.expiresAt);

  const load = useCallback(async () => {
    try { setBrowsers((await api("/api/extension/tokens")).tokens || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  // While a code is shown, the list refreshes so the new browser appears as soon as it pairs.
  useEffect(() => {
    if (!pairing) return undefined;
    const timer = setInterval(() => { void load(); }, 4000);
    return () => clearInterval(timer);
  }, [pairing, load]);
  useEffect(() => { if (pairing && minutesLeft === 0) setPairing(null); }, [pairing, minutesLeft]);

  async function connect() {
    setBusy(true); setError("");
    try { setPairing(await api("/api/extension/pairing-codes", { method: "POST" })); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  async function cancel() {
    setPairing(null);
    try { await api("/api/extension/pairing-codes", { method: "DELETE" }); } catch { /* the code expires on its own */ }
  }
  async function revoke(id) {
    if (confirming !== id) { setConfirming(id); return; }
    setConfirming(null);
    try { await api(`/api/extension/tokens/${encodeURIComponent(id)}`, { method: "DELETE" }); await load(); } catch (failure) { setError(failure.message); }
  }

  return (
    <section className="panel nya nyce" data-testid="chrome-extension-settings">
      <header className="nya-head">
        <div>
          <strong>{tr("chromeExtension.title")}</strong>
          <small>{tr("chromeExtension.intro")}</small>
        </div>
        {!pairing && <button type="button" className="nya-primary" onClick={connect} disabled={busy}>{tr("chromeExtension.connect")}</button>}
      </header>
      {error && <p className="nya-error" role="alert">{error}</p>}
      <ChromeAgentsPanel api={api} />
      <AccessRequests api={api} onApproved={() => setTimeout(() => { void load(); }, 3500)} />

      {pairing && (
        <div className="nya-reveal nyce-pairing" role="status">
          <ol className="nyce-steps">
            <li>{tr("chromeExtension.stepOpen")}</li>
            <li>{tr("chromeExtension.stepPaste")}</li>
          </ol>
          <div className="nya-code nya-secret nyce-link"><code>{connectionLink(origin, pairing.code)}</code><CopyButton text={connectionLink(origin, pairing.code)} label={tr("chromeExtension.copyLink")} /></div>
          <div className="nyce-code-row">
            <div><small>{tr("chromeExtension.server")}</small><code>{origin}</code></div>
            <div><small>{tr("chromeExtension.code")}</small><code className="nyce-code" data-testid="chrome-extension-code">{pairing.code}</code></div>
          </div>
          <p className="nyce-note">{tr("chromeExtension.expiresIn", minutesLeft)} {tr("chromeExtension.noPassword")}</p>
          <div className="nya-actions"><button type="button" className="nya-ghost" onClick={cancel}>{tr("common.cancel")}</button></div>
        </div>
      )}

      <div className="nya-list">
        {browsers.length === 0 && <p className="nya-empty">{tr("chromeExtension.none")}</p>}
        {browsers.map((browser) => (
          <article key={browser.id} className={`nya-token${browser.expired ? " expired" : ""}`}>
            <div className="nya-token-main">
              <strong>{browser.name}</strong>
              <small>
                {tr("api.created", day(browser.createdAt))}
                {" · "}{browser.lastUsedAt ? tr("api.used", day(browser.lastUsedAt)) : tr("api.neverUsedMasculine")}
              </small>
            </div>
            <button type="button" className={confirming === browser.id ? "nya-danger confirm" : "nya-danger"} onClick={() => revoke(browser.id)} onBlur={() => setConfirming(null)}>
              {confirming === browser.id ? tr("common.confirmRevocation") : tr("chromeExtension.disconnect")}
            </button>
          </article>
        ))}
      </div>
      <p className="nyce-note"><a href={PRIVACY_URL} target="_blank" rel="noreferrer">{tr("chromeExtension.privacy")}</a></p>
    </section>
  );
}
