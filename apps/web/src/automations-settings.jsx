// SPDX-License-Identifier: AGPL-3.0-only
import { flushSync } from "react-dom";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { listenCreate } from "./create-intents.js";
import "./automations.css";
import { tr, LOCALE, trKey } from "./i18n.js";
import { Button } from "./ui/button.jsx";
import { Select } from "./ui/select.jsx";
import { SectionActions } from "./shell/section-actions.jsx";
import { AppIcon } from "./app-icon.jsx";
import { Modal, useDirty } from "./ui/modal.jsx";
import { cronToSchedule, joinInterval, scheduleToCron, splitInterval, WEEK_ORDER } from "./automation-schedule.js";

const TRIGGERS = [
  ["cron", "clock", trKey("misc.setTime"), trKey("misc.everyDayWeekdaysEveryMonday")],
  ["every", "refresh", trKey("misc.regularly"), trKey("misc.everyNMinutesHoursDays")],
  ["once", "calendar", trKey("misc.justOnce"), trKey("misc.specificDateTime")],
  ["webhook", "globe", trKey("misc.whenServiceCalls"), trKey("misc.githubStripeCiWebhook")],
];
const FREQUENCY_LABELS = [["daily", trKey("common.everyDay")], ["weekdays", trKey("misc.mondayFriday")], ["weekly", trKey("misc.someDaysWeek")], ["monthly", trKey("notification.everyMonth")], ["hourly", trKey("misc.everyHour")]];
const INTERVAL_LABELS = [["minutes", trKey("api.minutes")], ["hours", trKey("api.hours")], ["days", trKey("api.days")]];
const DESTINATIONS = [
  ["new", trKey("misc.newThreadEachRun"), trKey("misc.eachRunStartsScratchOwn")],
  ["continue", trKey("misc.alwaysSameThread"), trKey("misc.conversationContinuesAgentRemembersPrevious")],
  ["fresh", trKey("misc.sameThreadFreshSession"), trKey("misc.previousThreadStoppedRelaunchedEach")],
];
const ASSISTANTS = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];
const FILTER_OPS = [["equals", trKey("api.equals")], ["not_equals", trKey("api.not")], ["in", trKey("misc.one")], ["contains", trKey("api.contains")], ["exists", trKey("api.exists")]];
const STATUS = {
  ok: trKey("misc.succeeded"), error: trKey("admin.failed"), skipped: trKey("api.skippedSkipped"), accepted: trKey("agent.launched"), filtered: trKey("misc.filtered"), duplicate: trKey("api.duplicate"),
  coalesced: trKey("api.coalesced"), rejected: trKey("playbooks.rejected"), paused: trKey("admin.paused"), limited: trKey("misc.rateLimited"), busy: trKey("api.busy"),
};
const GOOD = new Set(["ok", "accepted", "coalesced"]);
const BAD = new Set(["error", "rejected", "limited"]);
const SAMPLE = JSON.stringify({ action: "opened", pull_request: { number: 42, title: "Fix sign-in", html_url: "https://example.com/pr/42" } }, null, 2);

const when = (ms) => (ms ? new Date(ms).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const localInput = (ms) => { const date = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000); return date.toISOString().slice(0, 16); };

function blank() {
  return {
    name: "", prompt: "", enabled: true,
    trigger: { type: "cron", cron: "0 9 * * 1-5", everyMinutes: 60, at: localInput(Date.now() + 3_600_000) },
    destination: { mode: "new", project: "", assistant: "claude", supervised: true, worktree: false },
    webhook: { signature: { required: true, header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex" }, filters: [], dedupKey: "", coalesce: { key: "", windowSec: 120 } },
  };
}

function fromTask(task) {
  const base = blank();
  return {
    id: task.id, name: task.name, prompt: task.prompt, enabled: task.enabled,
    trigger: { ...base.trigger, ...task.trigger, at: task.trigger.at ? localInput(task.trigger.at) : base.trigger.at },
    destination: { ...base.destination, ...task.destination, project: task.destination.project || "" },
    webhook: task.webhook ? {
      signature: task.webhook.signature.required ? { ...task.webhook.signature } : { ...base.webhook.signature, required: false },
      filters: task.webhook.filters, dedupKey: task.webhook.dedupKey, coalesce: task.webhook.coalesce || base.webhook.coalesce,
    } : base.webhook,
  };
}

function payloadOf(form) {
  const trigger = { type: form.trigger.type };
  if (trigger.type === "cron") trigger.cron = form.trigger.cron;
  if (trigger.type === "every") trigger.everyMinutes = Number(form.trigger.everyMinutes);
  if (trigger.type === "once") trigger.at = new Date(form.trigger.at).getTime();
  const body = { name: form.name, prompt: form.prompt, enabled: form.enabled, trigger, destination: { ...form.destination, project: form.destination.project || null } };
  if (trigger.type === "webhook") {
    const signature = form.webhook.signature.required ? { required: true, header: form.webhook.signature.header, prefix: form.webhook.signature.prefix, encoding: form.webhook.signature.encoding } : { required: false };
    body.webhook = { signature, filters: form.webhook.filters, dedupKey: form.webhook.dedupKey, coalesce: form.webhook.coalesce.key ? form.webhook.coalesce : { key: "" } };
  }
  return body;
}

function CopyButton({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); }
  }
  return <button type="button" className="nyt-ghost" onClick={copy}>{done ? tr("common.copied") : tr(label)}</button>;
}

function Pill({ status }) {
  return <span className={`nyt-pill${GOOD.has(status) ? " good" : BAD.has(status) ? " bad" : ""}`}>{tr(STATUS[status] || status)}</span>;
}

function usePreview(api, form, sample) {
  const [state, setState] = useState(null);
  const body = JSON.stringify(payloadOf(form));
  const hook = form.trigger.type === "webhook";
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      let parsed = null;
      if (hook) { try { parsed = { body: JSON.parse(sample), headers: { "x-github-event": "pull_request", "x-github-delivery": "exemple-1" } }; } catch { parsed = null; } }
      try {
        const result = await api("/api/automations/preview", { method: "POST", body: JSON.stringify({ ...JSON.parse(body), sample: parsed }) });
        if (alive) setState({ result });
      } catch (failure) { if (alive) setState({ error: failure.message }); }
    }, 300);
    return () => { alive = false; clearTimeout(timer); };
  }, [api, body, sample, hook]);
  return state;
}

function NextRuns({ state }) {
  if (state?.error) return <p className="nyt-warn" role="alert">{state.error}</p>;
  const result = state?.result;
  if (!result?.nextRuns) return null;
  return (
    <div className="nyt-summary" aria-live="polite">
      <span className="nyt-summary-icon"><AppIcon name="clock" size={15} /></span>
      <div>
        <p>{tr("automations.runs", tr(result.label))}</p>
        <ol className="nyt-next" aria-label={tr("automations.nextRuns")}>{result.nextRuns.map((at) => <li key={at}>{when(at)}</li>)}</ol>
      </div>
    </div>
  );
}

function WebhookTester({ state, sample, setSample }) {
  const result = state?.result;
  return (
    <div className="nyt-tester">
      <label className="nyt-field">{tr("automations.sampleRequestBodyJson")}<textarea className="nyt-mono" rows={5} value={sample} onChange={(event) => setSample(event.target.value)} spellCheck={false} /></label>
      {state?.error && <p className="nyt-warn">{state.error}</p>}
      {result?.filters?.length > 0 && <ul className="nyt-checks">{result.filters.map((filter, index) => <li key={index} className={filter.matches ? "ok" : "no"}>{filter.matches ? "✓" : "✕"} {filter.path} {tr(FILTER_OPS.find(([id]) => id === filter.op)?.[1] || filter.op)} {filter.value}</li>)}</ul>}
      {result?.dedupKey && <p className="nyt-muted">{tr("automations.duplicateKey", result.dedupKey)}</p>}
      {result?.prompt !== undefined && <><span className="nyt-muted">{tr("automations.instructionAgentWillReceive")}</span><pre className="nyt-rendered">{result.prompt || tr("automations.emptyPrompt")}</pre></>}
    </div>
  );
}

function Filters({ filters, onChange }) {
  const set = (index, patch) => onChange(filters.map((filter, position) => (position === index ? { ...filter, ...patch } : filter)));
  return (
    <div className="nyt-filters">
      {filters.map((filter, index) => (
        <div className="nyt-filter" key={index}>
          <input aria-label={tr("automations.path")} value={filter.path} placeholder="headers.x-github-event" onChange={(event) => set(index, { path: event.target.value })} />
          <select aria-label={tr("automations.condition")} value={filter.op} onChange={(event) => set(index, { op: event.target.value })}>{FILTER_OPS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select>
          {filter.op !== "exists" && <input aria-label={tr("automations.value")} value={filter.value} placeholder={filter.op === "in" ? "opened, reopened" : "pull_request"} onChange={(event) => set(index, { value: event.target.value })} />}
          <button type="button" className="nyt-ghost" aria-label={tr("automations.removeFilter")} onClick={() => onChange(filters.filter((_, position) => position !== index))}>✕</button>
        </div>
      ))}
      {filters.length < 10 && <button type="button" className="nyt-link" onClick={() => onChange([...filters, { path: "", op: "equals", value: "" }])}>{tr("automations.addFilter")}</button>}
    </div>
  );
}

const dayName = (day) => new Intl.DateTimeFormat(LOCALE, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 29 + day)));

function ScheduleFields({ form, set }) {
  const plain = cronToSchedule(form.trigger.cron);
  const [draft, setDraft] = useState(() => plain || cronToSchedule("0 9 * * 1-5"));
  const schedule = draft && scheduleToCron(draft) === form.trigger.cron ? draft : plain || draft;
  const update = (patch) => { const next = { ...schedule, ...patch }; setDraft(next); set("trigger", { cron: scheduleToCron(next) }); };
  // At least one day stays selected.
  const toggleDay = (day) => { const days = schedule.days.includes(day) ? schedule.days.filter((item) => item !== day) : [...schedule.days, day]; if (days.length) update({ days }); };
  return (
    <div className="nyt-schedule">
      <div className="nyt-row">
        <label className="nyt-field">{tr("automations.frequencyFrequency")}
          <select value={plain ? schedule.frequency : "custom"} onChange={(event) => event.target.value !== "custom" && update({ frequency: event.target.value })}>
            {FREQUENCY_LABELS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}
            {!plain && <option value="custom">{tr("automations.customAdvanced")}</option>}
          </select>
        </label>
        {plain && schedule.frequency === "hourly" && <label className="nyt-field">{tr("automations.minute")}<input type="number" min={0} max={59} value={schedule.minute} onChange={(event) => update({ minute: Math.min(59, Math.max(0, Number(event.target.value) || 0)) })} /></label>}
        {plain && schedule.frequency === "monthly" && <label className="nyt-field">{tr("automations.dayMonth")}<input type="number" min={1} max={28} value={schedule.monthDay} onChange={(event) => update({ monthDay: event.target.value })} /></label>}
        {plain && schedule.frequency !== "hourly" && <label className="nyt-field">{tr("automations.at")}<input type="time" value={schedule.time} onChange={(event) => event.target.value && update({ time: event.target.value })} /></label>}
      </div>
      {plain && schedule.frequency === "weekly" && (
        <div className="nyt-field"><span>{tr("automations.days")}</span>
          <div className="nyt-days" role="group" aria-label={tr("automations.days")}>
            {WEEK_ORDER.map((day) => <button key={day} type="button" aria-pressed={schedule.days.includes(day)} className={schedule.days.includes(day) ? "active" : ""} onClick={() => toggleDay(day)}>{dayName(day)}</button>)}
          </div>
        </div>
      )}
      <details className="nyt-cron" open={!plain || undefined}>
        <summary>{tr("automations.cronExpressionAdvanced")}</summary>
        <label className="nyt-field">{tr("automations.cronExpressionMachineTime")}<input className="nyt-mono" value={form.trigger.cron} onChange={(event) => set("trigger", { cron: event.target.value })} spellCheck={false} /></label>
      </details>
    </div>
  );
}

function IntervalFields({ form, set }) {
  const [split, setSplit] = useState(() => splitInterval(form.trigger.everyMinutes));
  const update = (patch) => { const next = { ...split, ...patch }; setSplit(next); set("trigger", { everyMinutes: joinInterval(next.amount, next.unit) }); };
  return (
    <div className="nyt-row nyt-interval">
      <label className="nyt-field">{tr("automations.every")}<input type="number" min={1} max={split.unit === "days" ? 30 : split.unit === "hours" ? 720 : 43200} value={split.amount} onChange={(event) => update({ amount: event.target.value })} /></label>
      <label className="nyt-field">{tr("common.unit")}<select value={split.unit} onChange={(event) => update({ unit: event.target.value })}>{INTERVAL_LABELS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select></label>
    </div>
  );
}

function Editor({ api, projects, initial, onCancel, onSaved }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState(SAMPLE);
  const promptRef = useRef(null);
  const set = (key, patch) => setForm((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  const hook = form.trigger.type === "webhook";
  const preview = usePreview(api, form, sample);
  const customised = Boolean(initial.id) && (initial.destination.mode !== "new" || !initial.destination.supervised || initial.destination.worktree || initial.webhook.filters.length > 0);

  function insert(token) {
    const area = promptRef.current;
    const start = area?.selectionStart ?? form.prompt.length;
    const end = area?.selectionEnd ?? start;
    // Synchronous: a deferred cursor placement would cut off typing already started.
    flushSync(() => setForm({ ...form, prompt: form.prompt.slice(0, start) + token + form.prompt.slice(end) }));
    area?.focus();
    area?.setSelectionRange(start + token.length, start + token.length);
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const body = JSON.stringify(payloadOf(form));
      const result = form.id ? await api(`/api/automations/${encodeURIComponent(form.id)}`, { method: "PATCH", body }) : await api("/api/automations", { method: "POST", body });
      onSaved(result);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  const title = form.id ? tr("automations.editAutomation") : tr("automations.newAutomation");
  const dirty = useDirty(payloadOf(form));
  return (
    <Modal as="form" onSubmit={submit} className="nyt nyt-modal" bodyClassName="nyt-modal-body" size="lg" phone="full" title={title} onClose={onCancel} dismissible={!busy} dirty={!busy && dirty}
      actions={[
        { key: "cancel", label: tr("common.cancel"), dismiss: true, disabled: busy },
        { key: "save", label: form.id ? tr("common.save") : tr("automations.createAutomation"), type: "submit", variant: "primary", disabled: busy, busy },
      ]}>
      <label className="nyt-field">{tr("common.name")}<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={tr("automations.morningPrReview")} maxLength={80} required autoFocus /></label>

      <div className="nyt-field">
        <label htmlFor="nyt-prompt">{tr("automations.whatAgentShouldDo")}</label>
        <textarea id="nyt-prompt" ref={promptRef} rows={4} value={form.prompt} onChange={(event) => setForm({ ...form, prompt: event.target.value })} placeholder={hook ? tr("automations.reviewPrBodyPullRequest") : tr("automations.summarizeYesterdaysCommitsSuggestTodays")} required />
        {hook && (
          <div className="nyt-tokens">
            <span className="nyt-muted">{tr("automations.insertReceivedData")}</span>
            {["{{body.action}}", "{{headers.x-github-event}}", "{{query.ref}}", "{{body}}"].map((token) => <button key={token} type="button" className="nyt-chip" onClick={() => insert(token)}>{token}</button>)}
          </div>
        )}
      </div>

      <div className="nyt-field">
        <span>{tr("common.when")}</span>
        <div className="nyt-triggers" role="radiogroup" aria-label={tr("common.when")}>
          {TRIGGERS.map(([id, icon, label, hint]) => (
            <button key={id} type="button" role="radio" aria-checked={form.trigger.type === id} className={form.trigger.type === id ? "active" : ""} onClick={() => set("trigger", { type: id })}>
              <span className="nyt-trigger-icon"><AppIcon name={icon} size={16} /></span>
              <span className="nyt-trigger-text"><strong>{tr(label)}</strong><small>{tr(hint)}</small></span>
            </button>
          ))}
        </div>
      </div>
      {form.trigger.type === "cron" && <ScheduleFields form={form} set={set} />}
      {form.trigger.type === "every" && <IntervalFields form={form} set={set} />}
      {form.trigger.type === "once" && <label className="nyt-field nyt-narrow">{tr("automations.onThe")}<input type="datetime-local" value={form.trigger.at} onChange={(event) => set("trigger", { at: event.target.value })} /></label>}
      {hook
        ? <p className="nyt-help">{tr("automations.onceSavedNoyauGivesAddress")}</p>
        : <NextRuns state={preview} />}

      <div className="nyt-row">
        <label className="nyt-field">{tr("common.project")}<select value={form.destination.project} onChange={(event) => set("destination", { project: event.target.value })}><option value="">{tr("automations.noneWorkingFolder")}</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label className="nyt-field">{tr("common.agent")}<select value={form.destination.assistant} onChange={(event) => set("destination", { assistant: event.target.value })}>{ASSISTANTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      </div>

      <details className="nyt-advanced" open={customised || undefined}>
        <summary>{tr("automations.advancedOptions")}</summary>
        <div className="nyt-advanced-body">
          <div className="nyt-field"><span>{tr("automations.threadUsedEachRun")}</span>
            <div className="nyt-modes">
              {DESTINATIONS.map(([id, label, help]) => (
                <label key={id} className={form.destination.mode === id ? "active" : ""}>
                  <input type="radio" name="nyt-mode" checked={form.destination.mode === id} onChange={() => set("destination", { mode: id })} />
                  <span><b>{tr(label)}</b><small>{tr(help)}</small></span>
                </label>
              ))}
            </div>
          </div>
          <label className="nyt-check"><input type="checkbox" checked={form.destination.supervised} onChange={(event) => set("destination", { supervised: event.target.checked })} />
            <span><b>{tr("automations.askPermissionBeforeActing")}</b><small>{tr("automations.uncheckAutonomousThreadNotAllowed")}</small></span></label>
          <label className="nyt-check"><input type="checkbox" checked={form.destination.worktree} onChange={(event) => set("destination", { worktree: event.target.checked })} />
            <span><b>{tr("automations.workIsolatedWorktree")}</b><small>{tr("automations.separateBranchPerThreadLeaving")}</small></span></label>
          {hook && (
            <section className="nyt-group" aria-labelledby="nyt-reception">
              <h3 id="nyt-reception" className="nyt-group-title">{tr("automations.receiving")}</h3>
              <label className="nyt-check"><input type="checkbox" checked={form.webhook.signature.required} onChange={(event) => set("webhook", { signature: { ...form.webhook.signature, required: event.target.checked } })} />
                <span><b>{tr("automations.requireHmacSignature")}</b><small>{tr("automations.recommendedWithoutSignatureUrlAlone")}</small></span></label>
              {form.webhook.signature.required && (
                <div className="nyt-row nyt-three">
                  <label className="nyt-field">{tr("automations.header")}<input className="nyt-mono" value={form.webhook.signature.header} onChange={(event) => set("webhook", { signature: { ...form.webhook.signature, header: event.target.value } })} /></label>
                  <label className="nyt-field">{tr("automations.prefix")}<input className="nyt-mono" value={form.webhook.signature.prefix} onChange={(event) => set("webhook", { signature: { ...form.webhook.signature, prefix: event.target.value } })} /></label>
                  <label className="nyt-field">{tr("automations.encoding")}<select value={form.webhook.signature.encoding} onChange={(event) => set("webhook", { signature: { ...form.webhook.signature, encoding: event.target.value } })}><option value="hex">hex</option><option value="base64">base64</option></select></label>
                </div>
              )}
              <div className="nyt-field"><span>{tr("automations.filtersAllMustMatch")}</span><Filters filters={form.webhook.filters} onChange={(filters) => set("webhook", { filters })} /></div>
              <div className="nyt-row">
                <label className="nyt-field">{tr("automations.duplicateKeyIgnored7Days")}<input className="nyt-mono" value={form.webhook.dedupKey} placeholder="{{headers.x-github-delivery}}" onChange={(event) => set("webhook", { dedupKey: event.target.value })} /></label>
                <label className="nyt-field">{tr("automations.coalesce")}<input className="nyt-mono" value={form.webhook.coalesce.key} placeholder="{{body.pull_request.number}}" onChange={(event) => set("webhook", { coalesce: { ...form.webhook.coalesce, key: event.target.value } })} /></label>
                {form.webhook.coalesce.key && <label className="nyt-field nyt-narrow">{tr("automations.windowS")}<input type="number" min={10} max={3600} value={form.webhook.coalesce.windowSec} onChange={(event) => set("webhook", { coalesce: { ...form.webhook.coalesce, windowSec: Number(event.target.value) } })} /></label>}
              </div>
              <WebhookTester state={preview} sample={sample} setSample={setSample} />
            </section>
          )}
        </div>
      </details>
      {error && <p className="nyt-error" role="alert">{error}</p>}
    </Modal>
  );
}

function Reveal({ origin, created, onClose }) {
  const url = created.task.webhook?.path ? `${origin}${created.task.webhook.path}` : null;
  return (
    <div className="nyt-reveal" role="status">
      <p><b>{tr("automations.ready", created.task.name)}</b> {created.secret ? tr("automations.copySecretNowNoyauKeeps") : tr("automations.keepUrlPrivateEnoughTrigger")}</p>
      {url && <div className="nyt-code"><span className="nyt-k">{tr("common.url")}</span><code>{url}</code><CopyButton text={url} /></div>}
      {created.secret && <div className="nyt-code nyt-secret"><span className="nyt-k">{tr("automations.secret")}</span><code>{created.secret}</code><CopyButton text={created.secret} label={trKey("misc.copySecret")} /></div>}
      {created.secret && <p className="nyt-muted">{tr("automations.githubSettingsWebhooksPayloadUrl")}</p>}
      <div className="nyt-actions"><button type="button" className="nyt-ghost" onClick={onClose}>{tr("common.gotNoted")}</button></div>
    </div>
  );
}

function Deliveries({ api, task, onClose }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setItems((await api(`/api/automations/${encodeURIComponent(task.id)}/deliveries`)).deliveries); } catch (failure) { setError(failure.message); }
  }, [api, task.id]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="nyt-deliveries">
      <div className="nyt-subhead"><strong>{tr("automations.receivedDeliveries")}</strong><span><button type="button" className="nyt-ghost" onClick={load}>{tr("common.refresh")}</button> <button type="button" className="nyt-ghost" onClick={onClose}>{tr("common.close")}</button></span></div>
      {error && <p className="nyt-error">{error}</p>}
      {items?.length === 0 && <p className="nyt-muted">{tr("automations.noRequestReceivedYet")}</p>}
      {items?.map((item, index) => (
        <details key={`${item.at}-${index}`} className="nyt-delivery">
          <summary><Pill status={item.status} /><span className="nyt-code-num">{item.code}</span><span>{when(item.at)}</span>{item.reason && <span className="nyt-muted">{item.reason}</span>}</summary>
          <div className="nyt-delivery-body">
            {item.thread && <p>{tr("automations.thread", item.thread.name)}</p>}
            <p className="nyt-muted">{tr("automations.headersSignaturesCookiesHidden")}</p>
            <pre>{Object.entries(item.headers || {}).map(([key, value]) => `${key}: ${value}`).join("\n")}</pre>
            <p className="nyt-muted">{tr("automations.bodyBytes", item.size)}</p>
            <pre>{item.bodyPreview}</pre>
            {item.prompt && <><p className="nyt-muted">{tr("automations.promptSent")}</p><pre>{item.prompt}</pre></>}
          </div>
        </details>
      ))}
    </div>
  );
}

function TaskRow({ task, projects, onEdit, onRun, onToggle, onRemove, onRotate, onDeliveries }) {
  const [confirm, setConfirm] = useState(null);
  const project = projects.find((item) => item.id === task.destination.project)?.name || task.destination.project;
  const destination = tr(DESTINATIONS.find(([id]) => id === task.destination.mode)?.[1] || "");
  const ask = (kind, action) => () => { if (confirm === kind) { setConfirm(null); action(); } else setConfirm(kind); };
  return (
    <article className={`nyt-task${task.enabled ? "" : " paused"}`}>
      <div className="nyt-task-main">
        <strong>{task.name} {!task.enabled && <span className="nyt-pill">{tr("common.paused")}</span>} {task.destination.supervised ? null : <span className="nyt-pill warn">{tr("common.autonomous")}</span>}</strong>
        <small>
          {task.trigger.type === "webhook" ? tr("automations.eachWebhook", task.webhook?.signature.required ? tr("automations.signed") : tr("automations.unsigned")) : tr(task.scheduleLabel)}
          {task.nextRunAt ? ` · ${tr("automations.next", when(task.nextRunAt))}` : ""}
          {" · "}{destination}{project ? ` · ${project}` : ""}
        </small>
        {task.lastRun && <small className="nyt-last"><Pill status={task.lastRun.status} /> {when(task.lastRun.at)}{task.lastRun.thread && task.lastRun.thread.name !== task.name ? ` · ${task.lastRun.thread.name}` : ""}{task.lastRun.error ? ` · ${task.lastRun.error}` : ""}{task.lastRun.note ? ` · ${task.lastRun.note}` : ""}</small>}
      </div>
      <div className="nyt-task-actions">
        {task.trigger.type === "webhook"
          ? <button type="button" className="nyt-ghost" onClick={onDeliveries}>{tr("automations.deliveries")}</button>
          : <button type="button" className="nyt-ghost" onClick={onRun}>{tr("automations.runNow")}</button>}
        <button type="button" className="nyt-ghost" onClick={onToggle}>{task.enabled ? tr("common.pause") : tr("common.resume")}</button>
        <button type="button" className="nyt-ghost" onClick={onEdit}>{tr("common.edit")}</button>
        {task.trigger.type === "webhook" && <button type="button" className={confirm === "rotate" ? "nyt-danger confirm" : "nyt-ghost"} onClick={ask("rotate", onRotate)} onBlur={() => setConfirm(null)}>{confirm === "rotate" ? task.webhook?.signature.required ? tr("automations.confirmNewUrlNewSecret") : tr("automations.confirmOldUrlWillStop") : tr("automations.changeUrl")}</button>}
        <button type="button" className={confirm === "remove" ? "nyt-danger confirm" : "nyt-danger"} onClick={ask("remove", onRemove)} onBlur={() => setConfirm(null)}>{confirm === "remove" ? tr("common.confirmDeletion") : tr("common.delete")}</button>
      </div>
    </article>
  );
}

const DETECTED_STATUS = { err: ["bad", trKey("common.failedState")], run: ["good", trKey("common.running")], stop: ["", trKey("common.stopped")] };

// A timer or cron job found on the machine: it is changed where it was written, so the row has no action.
function DetectedRow({ item }) {
  const [tone, label] = DETECTED_STATUS[item.status] || [];
  const times = [item.scheduleText && tr(item.scheduleText), item.nextRun && tr("automations.next", when(item.nextRun)), item.lastRun && tr("automations.last", when(item.lastRun)), item.host].filter(Boolean);
  return (
    <article className={`nyt-task${item.status === "stop" ? " paused" : ""}`}>
      <div className="nyt-task-main">
        <strong>{item.name} {label && <span className={`nyt-pill ${tone}`.trim()}>{tr(label)}</span>}</strong>
        {item.what && item.what !== item.name && <small>{item.what}</small>}
        {times.length > 0 && <small>{times.join(" · ")}</small>}
      </div>
    </article>
  );
}

function DetectedAutomations({ items, projects, projectId }) {
  const groups = projects.map((project) => ({ project, items: items.filter((item) => item.projectId === project.id) })).filter((group) => group.items.length);
  if (!groups.length) return null;
  return (
    <div className="nyt-detected">
      <div className="nyt-subhead"><div><strong>{tr("automations.foundOnMachine")}</strong><small>{tr("automations.foundOnMachineHelp")}</small></div></div>
      {groups.map(({ project, items: found }) => (
        <details key={`${project.id}:${projectId}`} className="nyt-project" open={groups.length === 1}>
          <summary><span>{project.name}</span><span className="nyt-muted">{found.length}</span></summary>
          <div className="nyt-list">{found.map((item) => <DetectedRow key={item.id} item={item} />)}</div>
        </details>
      ))}
    </div>
  );
}

export default function AutomationsSettings({ api }) {
  const [tasks, setTasks] = useState(null);
  const [loadedProjects, setLoadedProjects] = useState(null);
  const [detected, setDetected] = useState([]);
  const [projectId, setProjectId] = useState("");
  const [editing, setEditing] = useState(null);
  const [created, setCreated] = useState(null);
  const [deliveries, setDeliveries] = useState(null);
  const [error, setError] = useState("");
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  const load = useCallback(async () => {
    try { setTasks((await api("/api/automations")).tasks || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => {
    void load();
    api("/api/projects").then((data) => setLoadedProjects(data.projects || [])).catch(() => setLoadedProjects([]));
    api("/api/automations/detected").then((data) => setDetected(data.automations || [])).catch(() => {});
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [api, load]);
  useEffect(() => listenCreate("automation", () => { setEditing(blank()); setCreated(null); }), []);

  const projects = loadedProjects || [];
  // The project filter sits above the list and the detected jobs below it: shown earlier, each would jump when the other arrives.
  const isReady = Boolean(loadedProjects && (tasks || error));
  const shownTasks = tasks?.filter((task) => !projectId || task.destination.project === projectId);
  const shownDetected = projectId ? detected.filter((item) => item.projectId === projectId) : detected;

  const act = (work) => async () => { try { setError(""); const result = await work(); await load(); return result; } catch (failure) { setError(failure.message); return null; } };

  return (
    <section className="panel nyt">
      <SectionActions>
        <Button onClick={() => window.dispatchEvent(new CustomEvent("noyau:open-workflows"))}>{tr("common.durableWorkflows")}</Button>
        {!editing && <Button variant="primary" onClick={() => { setEditing(blank()); setCreated(null); }}>{tr("automations.newAutomation")}</Button>}
      </SectionActions>
      {error && <p className="nyt-error" role="alert">{error}</p>}
      {editing && <Editor api={api} projects={projects} initial={editing} onCancel={() => setEditing(null)} onSaved={(result) => { setEditing(null); if (result.secret || (!editing.id && result.task.webhook)) setCreated(result); void load(); }} />}
      {created && <Reveal origin={origin} created={created} onClose={() => setCreated(null)} />}
      {projects.length > 1 && <Select className="nyt-project-filter" label={tr("common.project")} value={projectId} onChange={setProjectId} options={[{ value: "", label: tr("common.allProjects") }, ...projects.map((project) => ({ value: project.id, label: project.name }))]} />}
      {isReady && <div className="nyt-list">
        {tasks?.length === 0 && !editing && <p className="nyt-empty">{tr("automations.noAutomationsYetExampleEvery")}</p>}
        {tasks?.length > 0 && shownTasks.length === 0 && !editing && <p className="nyt-empty">{tr(shownDetected.length ? "automations.noneFromNoyau" : "automations.noneInProject")}</p>}
        {shownTasks?.map((task) => (
          <React.Fragment key={task.id}>
            <TaskRow task={task} projects={projects}
              onEdit={() => { setEditing(fromTask(task)); setCreated(null); }}
              onRun={act(() => api(`/api/automations/${encodeURIComponent(task.id)}/run`, { method: "POST" }))}
              onToggle={act(() => api(`/api/automations/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: !task.enabled }) }))}
              onRemove={act(() => api(`/api/automations/${encodeURIComponent(task.id)}`, { method: "DELETE" }))}
              onRotate={async () => { const result = await act(() => api(`/api/automations/${encodeURIComponent(task.id)}/rotate`, { method: "POST", body: JSON.stringify({ signature: Boolean(task.webhook?.signature.required) }) }))(); if (result) setCreated(result); }}
              onDeliveries={() => setDeliveries(deliveries === task.id ? null : task.id)} />
            {deliveries === task.id && <Deliveries api={api} task={task} onClose={() => setDeliveries(null)} />}
          </React.Fragment>
        ))}
      </div>}
      {isReady && <DetectedAutomations items={shownDetected} projects={projects} projectId={projectId} />}
    </section>
  );
}
