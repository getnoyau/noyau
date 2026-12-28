// SPDX-License-Identifier: AGPL-3.0-only
// The guided set-up of computer control: one step at a time, what is given is seen by itself, and the next step follows.
// The person answers macOS themselves; Noyau only asks, opens the exact pane and looks again.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { Modal } from "../ui/modal.jsx";
import { currentStep, errorKey, setupSteps, commandIn, unavailableKey } from "./setup-steps.js";

const HELPER = "/api/screen-control/helper";
const LIVE_MS = 2000;
const SKIPPED_KEY = "noyau-computer-setup-skipped";
const TITLES = {
  service: "computerSetup.step.service", unavailable: "computerSetup.step.unavailable", helper: "computerSetup.step.helper",
  "screen-recording": "computerSetup.step.screenRecording", accessibility: "computerSetup.step.accessibility", input: "computerSetup.step.input",
  switch: "computerSetup.step.switch", "all-agents": "computerSetup.step.allAgents", check: "computerSetup.step.check",
};
const HINTS = {
  "screen-recording": "computerSetup.hint.screenRecording", accessibility: "computerSetup.hint.accessibility", input: "computerSetup.hint.input",
  switch: "computerSetup.hint.switch", "all-agents": "computerSetup.hint.allAgents",
};
const STAGES = { downloading: "computerSetup.progress.downloading", building: "computerSetup.progress.building", starting: "computerSetup.progress.starting", removing: "computerSetup.progress.removing" };
const GRANT_OF = { "screen-recording": "screen", accessibility: "accessibility", input: "input" };

const readSkipped = () => { try { return JSON.parse(localStorage.getItem(SKIPPED_KEY)) || []; } catch { return []; } };
const keepSkipped = (ids) => { try { localStorage.setItem(SKIPPED_KEY, JSON.stringify(ids)); } catch { /* asked again next time */ } };

export const progressText = (helper) => (helper?.job?.state === "running" ? tr(STAGES[helper.job.stage] || "computerSetup.progress.starting") : "");

export function SetupDialog({ api, onClose, onChange = () => {} }) {
  const [state, setState] = useState(null);
  const [skipped, setSkipped] = useState(readSkipped);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [asked, setAsked] = useState("");
  const [check, setCheck] = useState("");
  const isChecking = useRef(false);

  const load = useCallback(async () => {
    const computer = (await api("/api/screen-control"))?.computer || null;
    const helper = computer?.hasHelperApp ? await api(HELPER) : null;
    setState({ computer, helper });
  }, [api]);

  useEffect(() => {
    let timer;
    let isGone = false;
    const next = async () => {
      if (document.visibilityState === "visible") await load().catch(() => {});
      if (!isGone) timer = setTimeout(next, LIVE_MS);
    };
    next();
    return () => { isGone = true; clearTimeout(timer); };
  }, [load]);

  const steps = state?.computer ? setupSteps({ ...state, skipped, isChecked: check === "ok" }) : [];
  const step = currentStep(steps);
  const id = step?.id || "";

  const act = async (name, work) => {
    setBusy(name);
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(tr(errorKey(failure)));
    } finally {
      await load().catch(() => {});
      onChange();
      setBusy("");
    }
  };
  const post = (path, body) => api(path, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });
  const put = (path, enabled) => api(path, { method: "PUT", body: JSON.stringify({ enabled }) });

  const runCheck = useCallback(async () => {
    if (isChecking.current) return;
    isChecking.current = true;
    setCheck("running");
    setError("");
    try {
      if (state?.helper) await api(`${HELPER}/check`, { method: "POST" });
      setCheck("ok");
    } catch (failure) {
      setCheck("failed");
      setError(tr(errorKey(failure)));
    } finally {
      isChecking.current = false;
    }
  }, [api, state?.helper]);
  useEffect(() => { if (id === "check" && !check) runCheck(); }, [id, check, runCheck]);
  // What was said about one step is not said about the next.
  useEffect(() => { setError(""); setAsked(""); }, [id]);

  const skip = () => { const next = [...skipped, id]; keepSkipped(next); setSkipped(next); };
  const helper = state?.helper;
  const running = progressText(helper);
  const isUpgrading = helper?.service?.upgrade?.state === "running";
  const grant = GRANT_OF[id];

  const action = () => {
    if (id === "service") return helper.service.canRepair && { label: tr("computerSetup.action.service"), run: () => act("service", () => post(`${HELPER}/service`)), isBusy: isUpgrading };
    if (id === "helper") return { label: tr(helper.installed ? "computerSetup.action.reinstall" : "screenControl.helperInstall"), run: () => act("install", () => post(HELPER)), isBusy: Boolean(running) };
    if (grant) return { label: tr("computerSetup.action.allow"), run: () => act("grant", async () => { await post(`${HELPER}/permissions`, { grant }); setAsked(id); }) };
    if (id === "switch") return { label: tr("computerSetup.action.switch"), run: () => act("switch", () => put("/api/screen-control/enabled", true)) };
    if (id === "all-agents") return { label: tr("computerSetup.action.allAgents"), run: () => act("all", () => put("/api/screen-control/all-agents", true)) };
    if (id === "check") return check === "failed" && { label: tr("computerSetup.action.retry"), run: runCheck };
    return null;
  };
  const primary = step ? action() : null;

  const sentence = () => {
    if (!state) return tr("computerSetup.loading");
    if (!step) return tr("computerSetup.ready");
    if (id === "service") {
      if (isUpgrading) return tr("computerSetup.progress.restarting");
      if (helper.service.reason === "not-service") return tr("computerSetup.service.notService");
      if (helper.service.reason === "node-old") return tr("computerSetup.service.nodeOld");
      return tr(helper.service.canRepair ? "computerSetup.service.outdated" : "computerSetup.service.manual");
    }
    if (id === "unavailable") return tr(unavailableKey(state.computer.reason), commandIn(state.computer.message));
    if (id === "helper") return running || tr("screenControl.helperMissing");
    if (id === "check") return tr(check === "failed" ? "computerSetup.hint.checkFailed" : "computerSetup.progress.checking");
    return tr(HINTS[id]);
  };
  const upgrade = helper?.service?.upgrade;
  const upgradeError = id === "service" && ["restored", "failed"].includes(upgrade?.state) ? tr(upgrade.state === "restored" ? "computerSetup.service.restored" : "computerSetup.service.failed") : "";
  const jobError = id === "helper" && helper?.job?.state === "failed" ? tr(errorKey({ code: helper.job.code })) : "";
  const shownError = error || jobError || upgradeError;
  const isWorking = Boolean(busy || running || isUpgrading || check === "running");

  const actions = [
    step?.isOptional && { label: tr("computerSetup.action.skip"), variant: "ghost", onClick: skip, disabled: isWorking },
    grant && { label: tr("screenControl.helperReveal"), variant: "secondary", onClick: () => act("reveal", () => post(`${HELPER}/reveal`)), disabled: isWorking },
    primary && { label: primary.label, variant: "primary", onClick: primary.run, disabled: isWorking, busy: primary.isBusy || Boolean(busy) },
    state && !step && { label: tr("computerSetup.action.done"), variant: "primary", onClick: onClose },
  ].filter(Boolean);

  return (
    <Modal open onClose={onClose} title={tr("computerSetup.title")} size="md" actions={actions}>
      <div className="computer-setup" data-testid="computer-setup" data-step={id || (state ? "ready" : "")}>
        <ol className="computer-setup-steps">
          {steps.map((item) => (
            <li key={item.id} data-step={item.id} className={item.isDone ? "is-done" : item.id === id ? "is-current" : ""} aria-current={item.id === id ? "step" : undefined}>
              <span className="computer-setup-mark" aria-hidden="true">{item.isDone ? "✓" : ""}</span>
              <span>{tr(TITLES[item.id])}{item.isDone && <span className="computer-setup-done"> {tr("computerSetup.doneMark")}</span>}</span>
            </li>
          ))}
        </ol>
        <p className="computer-setup-text" role="status">{sentence()}</p>
        {isWorking && <div className="computer-setup-progress" role="progressbar" aria-label={running || tr("computerSetup.progress.working")}><span /></div>}
        {grant && <p className="computer-setup-note">{tr(asked === id ? "computerSetup.hint.afterAsk" : "screenControl.helperDrag")}</p>}
        {(id === "screen-recording" || id === "check") && <p className="computer-setup-note">{tr("screenControl.helperCaptureDialog")}</p>}
        {shownError && <p className="computer-setup-error" role="alert">{shownError}</p>}
        <p className="computer-setup-note computer-setup-phone">{tr("computerSetup.onTheComputer")}</p>
      </div>
    </Modal>
  );
}
