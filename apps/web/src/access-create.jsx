// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { openChromeSettings } from "./chrome-agents.jsx";
import { LANGUAGE, tr } from "./i18n.js";
import { openConversation } from "./playbook-run-agent-live.jsx";
import { missingText } from "./screen-control/missing-text.js";
import { openComputerSetup } from "./screen-control/setup-store.js";
import { openPlaybook } from "./skill-links.js";
import { Banner } from "./ui/banner.jsx";
import { Button } from "./ui/button.jsx";
import { Modal } from "./ui/modal.jsx";
import { Skeleton } from "./ui/skeleton.jsx";
import { LockScreen, vaultSessions } from "./vault-view.jsx";
import "./access-create.css";

// "Create it for me": an agent creates a service's API key on this computer, in the user's browser. Shown in a playbook's access session and, in a
// window, for a plugin that asks for a connection. Keys never come here: only the state of the work does.
const POLL_MS = 3000;
const pick = (text) => text?.[LANGUAGE] || text?.en || "";
export const isLiveSetup = (setup) => ["working", "vault-locked"].includes(setup?.status);
export const setupsPath = (projectId) => `/api/projects/${encodeURIComponent(projectId)}/access-setups`;

// Who does what, before anything starts.
function Parts({ service }) {
  return <div className="nykey-parts">
    <div><strong>{tr("accessCreate.agentDoes")}</strong><ul>{service.agent.map((item) => <li key={pick(item)}>{pick(item)}</li>)}</ul></div>
    <div><strong>{tr("accessCreate.youDo")}</strong><ul>{service.founder.map((item) => <li key={pick(item)}>{pick(item)}</li>)}</ul></div>
  </div>;
}

// origin: { run, access } for a playbook, { plugin, connection } for a plugin. onChange(setup) after each new state.
// logins: names of the vault logins the agent may type here, once the person agreed.
// unlock: shows the vault's lock here (a playbook already did it above).
export function AccessCreate({ api, project, serviceId, origin, logins = [], unlock = false, onChange, onUnavailable }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [isolated, setIsolated] = useState(false);
  const [vault, setVault] = useState(null);
  const path = setupsPath(project.id);
  const vaultPath = `/api/projects/${encodeURIComponent(project.id)}/vault`;
  const seen = useRef("");
  const callbacks = useRef({});
  callbacks.current = { onChange, onUnavailable };
  // In a window opened to connect, a key connected earlier is over: the plugin asks again because it no longer has it.
  const past = useRef(null);
  const setup = data?.setups.find((item) => item.service === serviceId && item.id !== past.current) || null;
  const service = data?.services.find((item) => item.id === serviceId) || null;
  const live = isLiveSetup(setup);

  const put = useCallback((next) => setData((current) => current && { ...current, setups: [...current.setups.filter((item) => item.service !== next.service), next] }), []);
  const load = useCallback(() => api(path).then((reply) => {
    if (unlock && past.current === null) past.current = reply.setups.find((item) => item.service === serviceId && item.status === "connected")?.id || "";
    setData(reply); setError(""); if (!reply.services.some((item) => item.id === serviceId)) callbacks.current.onUnavailable?.(); }), [api, path, serviceId, unlock]);
  const readVault = useCallback(() => api(`${vaultPath}/status`, { headers: vaultSessions.get(project.id) ? { "X-Noyau-Vault": vaultSessions.get(project.id) } : {} }).then(setVault, () => setVault({ initialized: false, unlocked: false })), [api, vaultPath, project.id]);

  useEffect(() => { load().catch((failure) => { setError(failure.message); callbacks.current.onUnavailable?.(); }); }, [load]);
  useEffect(() => { if (unlock) void readVault(); }, [unlock, readVault, setup?.status]);
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") load().catch(() => {}); }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);
  useEffect(() => {
    const state = setup ? `${setup.id}:${setup.status}` : "";
    if (!data || seen.current === state) return;
    seen.current = state;
    callbacks.current.onChange?.(setup);
  }, [data, setup]);

  const run = async (what, work) => {
    setBusy(what); setError("");
    try { put((await work()).setup); }
    catch (failure) { setError(failure.message); if (failure.status === 423) void readVault(); }
    finally { setBusy(""); }
  };
  const start = () => run("start", () => api(path, { method: "POST", body: JSON.stringify({ service: serviceId, ...origin, ...(isolated ? { browser: "chromium" } : {}), founderLanguage: LANGUAGE }) }));
  const check = () => run("check", () => api(`${path}/${encodeURIComponent(setup.id)}/check`, { method: "POST", body: "{}" }));
  const cancel = () => run("cancel", () => api(`${path}/${encodeURIComponent(setup.id)}`, { method: "DELETE" }));
  const opened = (reply) => {
    vaultSessions.set(project.id, reply.token);
    setVault({ initialized: true, unlocked: true });
    if (setup?.status === "vault-locked") void check();
  };

  if (!data || (unlock && !vault)) return error ? <Banner tone="error">{error}</Banner> : <div className="nykey" aria-busy="true"><Skeleton height="5rem" /></div>;
  if (!service) return null;
  const note = service.note && <p className="nykey-about"><AppIcon name="info" size={14} /><span>{pick(service.note)}</span></p>;
  const failure = error && <Banner tone="error">{error}</Banner>;
  const lock = <div className="vault-view nykey-lock"><LockScreen initialized={vault?.initialized !== false} projectName={project.name} call={(route, options) => api(vaultPath + route, options)} onOpen={opened} /></div>;

  if (setup?.status === "working") return <div className="nykey" data-testid="access-create" data-status="working">
    <p className="nykey-now" role="status"><AppIcon name="spinner" size={16} /><span><strong>{tr("accessCreate.working", service.name)}</strong><small>{tr("accessCreate.workingHint")}</small></span></p>
    {failure}
    <div className="nykey-actions">
      <Button variant="ghost" busy={busy === "cancel"} onClick={cancel}>{tr("accessCreate.stop")}</Button>
      {setup.agentId && <Button variant="secondary" onClick={() => openConversation(setup.agentId)}>{tr("accessCreate.openAgent")}</Button>}
    </div>
  </div>;
  if (setup?.status === "vault-locked") return <div className="nykey" data-testid="access-create" data-status="vault-locked">
    <Banner tone="warning">{tr("accessCreate.vaultLocked", service.name)}</Banner>
    {failure}
    {vault?.unlocked || !unlock ? <div className="nykey-actions"><Button variant="primary" busy={busy === "check"} onClick={check}>{tr("accessCreate.checkKey")}</Button></div> : lock}
  </div>;
  if (setup?.status === "connected" && !busy) return <div className="nykey" data-testid="access-create" data-status="connected">
    <Banner tone="success" title={tr("accessCreate.connected", service.name)}>{tr("accessCreate.connectedHint")}</Banner>
    {note}
    {failure}
    <div className="nykey-actions"><Button variant="secondary" busy={busy === "start"} onClick={start}>{tr("accessCreate.checkAgain")}</Button></div>
  </div>;

  const { computer, chrome, missing } = data.browsers;
  const notReady = !computer && !chrome && !isolated;
  const setUp = missing?.action === "computer" && <Button size="sm" onClick={openComputerSetup}>{tr("computerSetup.title")}</Button>;
  return <div className="nykey" data-testid="access-create" data-status={setup?.status || "idle"}>
    {setup?.status === "failed" && !error && (setup.isMissing && service.needs
      ? <Banner tone="warning">{pick(service.needs.missing)}<span className="nykey-browsers"><Button size="sm" onClick={() => openPlaybook(service.needs.playbook)}>{tr("accessCreate.openPlaybook")}</Button></span></Banner>
      : <Banner tone="error">{setup.error}</Banner>)}
    {failure}
    <Parts service={service} />
    {logins.length > 0 && <p className="nykey-about" data-testid="access-create-logins"><AppIcon name="lock" size={14} /><span>{tr("accessCreate.vaultLogins", logins.join(", "))}</span></p>}
    {note}
    {unlock && !vault.unlocked ? lock : <>
      {notReady && <Banner tone="info" title={tr("accessCreate.notReady")}>
        {missingText(missing)}
        <span className="nykey-browsers">
          {setUp}
          <Button size="sm" variant="ghost" onClick={openChromeSettings}>{tr("accessCreate.useExtension")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setIsolated(true)}>{tr("playbooks.useIsolatedBrowser")}</Button>
        </span>
      </Banner>}
      {computer && !isolated && <p className="nykey-about" data-testid="access-create-screen"><AppIcon name="monitor" size={14} /><span>{tr("accessCreate.usesScreen")}</span></p>}
      {!computer && chrome && !isolated && <Banner tone="info">
        {tr("accessCreate.usesExtension", missingText(missing))}
        {setUp && <span className="nykey-browsers">{setUp}</span>}
      </Banner>}
      <div className="nykey-actions">
        {isolated && <span className="nykey-note">{tr("playbooks.isolatedChosen")}</span>}
        <Button variant="primary" busy={busy === "start"} disabled={notReady} onClick={start}>{setup?.status === "failed" ? tr("accessCreate.tryAgain") : tr("accessCreate.create")}</Button>
      </div>
    </>}
  </div>;
}

// The window a plugin's "Connect" opens: Noyau's own, so the person sees which plugin, service and project it is for.
export default function AccessCreateDialog({ api, plugin, project, serviceId, serviceName, connection, onClose }) {
  const last = useRef(null);
  return <Modal open onClose={() => onClose(last.current)} title={tr("accessCreate.dialogTitle", serviceName)} description={tr("accessCreate.dialogFor", plugin.name, project.name)} actions={[{ label: tr("common.close"), variant: "secondary", onClick: () => onClose(last.current) }]}>
    <AccessCreate api={api} project={project} serviceId={serviceId} origin={{ plugin: plugin.id, connection }} unlock onChange={(setup) => { last.current = setup; }} />
  </Modal>;
}
