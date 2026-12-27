// SPDX-License-Identifier: AGPL-3.0-only
// "Chrome for agents": this computer's Chrome (Noyau for Chrome) and each engine's own Chrome tool, live, with the fix
// for what is missing. Used by Settings and by the playbooks that work in the founder's Chrome.
import React, { Fragment, useCallback, useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { EngineMark } from "./engine-mark.jsx";
import { tr } from "./i18n.js";
import { SignInModal } from "./sign-in-modal.jsx";
import { Button } from "./ui/button.jsx";

export const CHROME_EXTENSION_GUIDE_URL = "https://getnoyau.com/docs/chrome-extension/";
const POLL_MS = 5000;
const ENGINE_LABELS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

// Settings > Chrome for agents, from anywhere (a playbook's prerequisite).
export function openChromeSettings() {
  window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: "/?view=settings&section=chrome" } }));
}

export function useChromeAgents(api, { enabled = true, pollMs = POLL_MS } = {}) {
  const [status, setStatus] = useState(null);
  const load = useCallback(() => api("/api/chrome-agents").then(setStatus).catch(() => {}), [api]);
  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    if (!pollMs) return undefined;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, pollMs);
    return () => clearInterval(timer);
  }, [enabled, pollMs, load]);
  return { status, reload: load };
}

function StatusDot({ ok }) {
  return <span className={`nyca-dot ${ok ? "is-ok" : "is-missing"}`} aria-hidden="true" />;
}

const ACCOUNT_CHROME = {
  ready: () => tr("chromeAgents.accountReady"),
  longSignIn: () => tr("chromeAgents.accountLongSignIn"),
  provider: () => tr("chromeAgents.accountProvider"),
  signedOut: () => tr("chromeAgents.accountSignedOut"),
};

function engineState(engine) {
  const accounts = engine.accounts || [];
  const able = accounts.filter((account) => account.chrome === "ready").length;
  if (able < accounts.length) return able ? tr("chromeAgents.someAccounts", able, accounts.length) : tr("chromeAgents.noAccount");
  return engine.ready ? engine.via : tr("chromeAgents.noChromeTool");
}

// Claude in Chrome depends on how each account signed in: which ones can use it, and the sign-in that brings it back.
function ClaudeAccounts({ api, accounts, reload }) {
  const [signing, setSigning] = useState(null);
  return <>
    {accounts.map((account) => <div key={account.id} className="nyca-row" data-testid="chrome-claude-account" data-chrome={account.chrome}>
      <span className="nyca-icon nyca-under-mark" aria-hidden="true" />
      <span className="nyca-text">
        <strong>{account.id === "primary" ? tr("chromeAgents.mainAccount") : account.name}</strong>
        <small><StatusDot ok={account.chrome === "ready"} />{ACCOUNT_CHROME[account.chrome]?.()}</small>
      </span>
      {["longSignIn", "signedOut"].includes(account.chrome) && <span className="nyca-actions">
        <Button aria-label={`${tr("claude.signInAgain")}: ${account.name}`} onClick={() => setSigning(account)}>{tr("claude.signInAgain")}</Button>
      </span>}
    </div>)}
    {signing && <SignInModal api={api} engine="claude" account={signing.id === "primary" ? "main" : signing.id} name={`Claude · ${signing.name}`} wantsChrome onClose={() => setSigning(null)} onConnected={reload} />}
  </>;
}

export function ChromeAgentsPanel({ api }) {
  const { status, reload } = useChromeAgents(api);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function configure(id) {
    setBusy(id); setError("");
    try { await api(`/api/chrome-agents/${encodeURIComponent(id)}`, { method: "POST" }); await reload(); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }
  if (!status) return <div className="nyca nyca-skeleton" aria-busy="true" />;
  const chrome = status.chrome || {};
  const reachable = chrome.reachable ?? chrome.paired;
  const names = (chrome.browsers || []).map((browser) => browser.name).filter(Boolean);
  return <div className="nyca" data-testid="chrome-agents">
    <div className="nyca-row" data-testid="chrome-agents-noyau" data-ready={reachable ? "yes" : "no"}>
      <span className="nyca-icon"><AppIcon name="globe" size={16} /></span>
      <span className="nyca-text">
        <strong>{tr("chromeAgents.noyauForChrome")}</strong>
        <small><StatusDot ok={reachable} />{chrome.paired ? (names.join(", ") || tr("chromeAgents.connected")) + (chrome.online ? "" : ` · ${tr(reachable ? "chromeAgents.asleep" : "chromeAgents.notAnswering")}`) : tr("chromeAgents.notConnected")}</small>
      </span>
      {!reachable && <span className="nyca-actions">
        <a className="nya-ghost" href={CHROME_EXTENSION_GUIDE_URL} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("chromeAgents.install")}</a>
      </span>}
    </div>
    {(status.engines || []).map((engine) => <Fragment key={engine.id}><div className="nyca-row" data-testid={`chrome-agents-${engine.id}`} data-ready={engine.ready ? "yes" : "no"}>
      <EngineMark id={engine.id} label={ENGINE_LABELS[engine.id]} size={18} />
      <span className="nyca-text">
        <strong>{ENGINE_LABELS[engine.id] || engine.id}</strong>
        <small><StatusDot ok={engine.ready} />{engineState(engine)}</small>
      </span>
      {engine.action?.kind === "link" && <span className="nyca-actions"><a className="nya-ghost" href={engine.action.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("chromeAgents.install")}</a></span>}
      {engine.action?.kind === "configure" && <span className="nyca-actions"><button type="button" className="nya-primary" disabled={busy === engine.id} onClick={() => configure(engine.id)}>{busy === engine.id ? tr("common.preparing") : tr("chromeAgents.configure")}</button></span>}
    </div>{engine.accounts?.length > 0 && <ClaudeAccounts api={api} accounts={engine.accounts} reload={reload} />}</Fragment>)}
    {(status.local || []).length > 0 && <LocalBrowsers api={api} browsers={status.local} reload={reload} />}
    <AskFirst api={api} on={Boolean(chrome.askFirst)} reload={reload} />
    {(chrome.sites || []).length > 0 && <AllowedSites api={api} sites={chrome.sites} reload={reload} />}
    <OtherComputer />
    {error && <p className="nya-error" role="alert">{error}</p>}
  </div>;
}

// Google Chrome loads an extension Noyau did not get from its store only by hand: the steps and the folder to give it.
function ManualLoad({ folder }) {
  const [isCopied, setIsCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(folder).then(() => { setIsCopied(true); setTimeout(() => setIsCopied(false), 1600); }, () => {});
  return <div className="nyca-manual" data-testid="chrome-local-manual">
    <ol className="nyce-steps">
      <li>{tr("chromeAgents.manualOpen")}</li>
      <li>{tr("chromeAgents.manualLoad")}</li>
    </ol>
    <div className="nya-code"><code>{folder}</code><button type="button" className="nya-ghost" onClick={copy}>{isCopied ? tr("common.copied") : tr("chromeAgents.copyFolder")}</button></div>
  </div>;
}

// One click per browser of the computer running Noyau: copy, pair ahead, always loaded, restarted with its tabs.
// "Installed" only once the extension has answered.
function LocalBrowsers({ api, browsers, reload }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [profiles, setProfiles] = useState({});
  async function act(id, method, action = "") {
    setBusy(`${id}:${action || method}`); setError("");
    const body = action === "install" ? JSON.stringify({ profile: profiles[id] || "" }) : undefined;
    try { await api(`/api/chrome-agents/browsers/${encodeURIComponent(id)}${action ? `/${action}` : ""}`, { method, body }); await reload(); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }
  return <>
    <div className="nyca-heading">{tr("chromeAgents.thisComputer")}</div>
    {browsers.map((browser) => {
      const isBusy = busy.startsWith(`${browser.id}:`);
      const outdated = browser.installed && browser.version !== browser.latest;
      const isNew = !browser.installed && !browser.pending;
      const state = browser.installed ? `${tr("chromeAgents.installedVersion", browser.version || "?")}${browser.connected ? ` · ${tr("chromeAgents.connected")}` : ""}`
        : browser.pending ? tr(browser.manual ? "chromeAgents.waitingLoad" : "chromeAgents.waitingStart") : tr("chromeAgents.notInstalled");
      return <div key={browser.id} className="nyca-row" data-testid={`chrome-local-${browser.id}`} data-installed={browser.installed ? "yes" : "no"}>
        <span className="nyca-icon"><AppIcon name="globe" size={16} /></span>
        <span className="nyca-text">
          <strong>{browser.name}</strong>
          <small><StatusDot ok={browser.installed && browser.connected} />{state}</small>
          {isNew && <small>{tr(browser.manual ? "chromeAgents.manualNote" : "chromeAgents.restartNote", browser.name)}</small>}
        </span>
        <span className="nyca-actions">
          {isNew && !browser.manual && browser.profiles.length > 1 && <select className="nyca-profile" aria-label={tr("chromeAgents.profile")} value={profiles[browser.id] || browser.profiles[0].dir}
            onChange={(event) => setProfiles((current) => ({ ...current, [browser.id]: event.target.value }))}>
            {browser.profiles.map((profile) => <option key={profile.dir} value={profile.dir}>{profile.name}</option>)}
          </select>}
          {isNew && <button type="button" className="nya-primary" disabled={isBusy} onClick={() => act(browser.id, "POST", "install")} data-testid={`chrome-local-install-${browser.id}`}>
            {isBusy ? tr("chromeAgents.installing") : tr("chromeAgents.install")}</button>}
          {outdated && <button type="button" className="nya-primary" disabled={isBusy} onClick={() => act(browser.id, "POST", "update")}>{tr("chromeAgents.update")}</button>}
          {!isNew && <button type="button" className="nya-ghost" disabled={isBusy} onClick={() => act(browser.id, "DELETE")}>{tr("chromeAgents.remove")}</button>}
        </span>
        {browser.pending && browser.folder && <ManualLoad folder={browser.folder} />}
      </div>;
    })}
    {error && <p className="nya-error" role="alert">{error}</p>}
  </>;
}

// Off by default: agents open sites, accept cookie banners and terms on their own. On, each new site waits for an Allow.
function AskFirst({ api, on, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    setBusy(true); setError("");
    try { await api("/api/chrome-agents/ask-first", { method: "PUT", body: JSON.stringify({ askFirst: !on }) }); await reload(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <>
    <div className="nyca-row nyca-switch-row" data-testid="chrome-ask-first" data-on={on ? "yes" : "no"}>
      <span className="nyca-icon"><AppIcon name="lock" size={16} /></span>
      <span className="nyca-text">
        <strong>{tr("chromeAgents.askFirst")}</strong>
        <small>{tr(on ? "chromeAgents.askFirstOn" : "chromeAgents.askFirstOff")}</small>
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={tr("chromeAgents.askFirst")} disabled={busy} className={`ny-switch${on ? " on" : ""}`} onClick={toggle}><span aria-hidden="true" /></button>
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
  </>;
}

// Sites allowed once for every agent: the next lending of one never asks again; Remove makes it ask.
function AllowedSites({ api, sites, reload }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function remove(site) {
    setBusy(site); setError("");
    try { await api("/api/chrome-agents/sites", { method: "DELETE", body: JSON.stringify({ site }) }); await reload(); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }
  return <>
    <div className="nyca-heading">{tr("chromeAgents.allowedSites")}</div>
    {sites.map(({ site }) => <div key={site} className="nyca-row" data-testid="chrome-allowed-site">
      <span className="nyca-icon"><AppIcon name="globe" size={16} /></span>
      <span className="nyca-text">
        <strong>{site.replace(/^https?:\/\//, "")}</strong>
        <small>{tr("chromeAgents.allowedSiteNote")}</small>
      </span>
      <span className="nyca-actions"><button type="button" className="nya-ghost" disabled={busy === site} onClick={() => remove(site)}>{tr("chromeAgents.remove")}</button></span>
    </div>)}
    {error && <p className="nya-error" role="alert">{error}</p>}
  </>;
}

function OtherComputer() {
  return <div className="nyca-row nyca-other" data-testid="chrome-other-computer">
    <span className="nyca-icon"><AppIcon name="download" size={16} /></span>
    <span className="nyca-text">
      <strong>{tr("chromeAgents.otherComputer")}</strong>
      <ol className="nyca-guide">
        <li>{tr("chromeAgents.otherGuide1")}</li>
        <li>{tr("chromeAgents.otherGuide2")}</li>
        <li>{tr("chromeAgents.otherGuide3")}</li>
      </ol>
    </span>
    <span className="nyca-actions"><a className="nya-ghost" href="/api/chrome-agents/extension.zip" download="noyau-for-chrome.zip"><AppIcon name="download" size={14} />{tr("chromeAgents.download")}</a></span>
  </div>;
}
