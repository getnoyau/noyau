// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { tr, trCount, trKey } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { saveBlob } from "./project-file-utils.js";
import "./tool-import-panel.css";
import "./systems-panel.css";

// A "system": chosen agents, skills and automations saved as one file, and that file loaded back with every item shown first.
// Sits under "Import from another tool" in Settings and shares its look.

const MAX_FILE = 20 * 1024 * 1024;
const GROUPS = [
  ["agents", trKey("common.agents")], ["skills", trKey("common.skills")], ["automations", trKey("common.automations")],
  ["mcpServers", trKey("toolImport.mcpServers")], ["vaultEntries", trKey("systems.vaultEntries")], ["facts", trKey("systems.facts")],
];
const LABEL = Object.fromEntries(GROUPS);
const STATUS = { new: trKey("toolImport.statusNew"), exists: trKey("toolImport.statusExists"), conflict: trKey("systems.statusRenamed"), refused: trKey("systems.statusRefused") };
const FINDING = { secret: trKey("systems.findingSecret"), email: trKey("systems.findingEmail"), homePath: trKey("systems.findingHomePath") };
const ENGINES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

function decode(base64) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return bytes.includes(0) ? null : new TextDecoder().decode(bytes);
}

const Text = ({ label, value }) => (value ? <div className="nysy-field"><span>{label}</span><pre>{value}</pre></div> : null);

const Removed = ({ names }) => (names?.length ? <p className="nysy-removed">{tr("systems.removed", names.join(", "))}</p> : null);

function Skill({ skill }) {
  return <div className="nysy-skill">
    <Removed names={skill.removed} />
    <Text label={`${skill.name} / SKILL.md`} value={skill.content || skill.text} />
    {(skill.files || []).map((file) => <Text key={file.path} label={`${skill.name} / ${file.path}`} value={decode(file.base64) ?? tr("systems.binaryFile", Math.ceil(file.base64.length * 3 / 4))} />)}
  </div>;
}

function scheduleText(trigger) {
  if (trigger.type === "cron") return `cron ${trigger.cron}`;
  if (trigger.type === "every") return tr("systems.everyMinutes", trigger.everyMinutes);
  if (trigger.type === "once") return tr("systems.once", trigger.at);
  return tr("systems.webhookTrigger");
}

// Everything an item carries, whether it is about to leave (export) or to arrive (import).
function Content({ kind, data }) {
  if (kind === "skills") return <Skill skill={data} />;
  if (kind === "agents") return <>
    <p className="nysy-meta">{[ENGINES[data.engine || data.assistant] || data.engine || data.assistant, data.model, data.effort, data.project].filter(Boolean).join(" · ")}</p>
    <Text label={tr("systems.role")} value={data.description} />
    {(data.skills || []).map((skill) => <Skill key={skill.name} skill={skill} />)}
    {data.refusedSkills?.length > 0 && <p className="nysy-removed">{tr("systems.skillsLeftOut", data.refusedSkills.join(", "))}</p>}
  </>;
  if (kind === "automations") {
    const engine = data.engine || data.destination?.assistant;
    return <>
      <p className="nysy-meta">{[scheduleText(data.trigger), ENGINES[engine] || engine, data.model || data.destination?.model, data.project].filter(Boolean).join(" · ")}</p>
      <Removed names={data.removed} />
      <Text label={tr("systems.prompt")} value={data.prompt} />
      {data.webhook?.filters?.length > 0 && <Text label={tr("systems.filters")} value={data.webhook.filters.map((filter) => `${filter.path} ${filter.op} ${filter.value}`).join("\n")} />}
      {data.webhook && <p className="nysy-meta">{tr("systems.newWebhookAddress")}</p>}
    </>;
  }
  return <Text label={[data.subject, data.project].filter(Boolean).join(" · ")} value={data.text} />;
}

function Choices({ groups, selected, toggle, testid }) {
  return groups.map(([kind, items]) => <fieldset key={kind} className="nyim-group" data-testid={`${testid}-${kind}`}>
    <legend><span>{tr(LABEL[kind])} <small>{items.length}</small></span></legend>
    {items.map((item) => <label key={item.id} className="nyim-row">
      <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
      <span className="nyim-row-text"><b title={item.name}>{item.name}</b>{item.detail && <small title={item.detail}>{item.detail}</small>}</span>
    </label>)}
  </fieldset>);
}

function useSelection() {
  const [selected, setSelected] = useState(() => new Set());
  const toggle = (id) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return [selected, setSelected, toggle];
}

// quiet: reading, checking and previewing save nothing, so Settings must not say "Saved".
const post = (api, url, body) => api(url, { method: "POST", body: JSON.stringify(body), quiet: true });

function ExportSystem({ api, save }) {
  const [items, setItems] = useState(null);
  const [review, setReview] = useState(null);
  const [selected, setSelected, toggle] = useSelection();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  async function run(work) {
    setBusy(true); setError(""); setSaved("");
    try { await work(); }
    catch (failure) { setError(failure.message || tr("systems.exportFailed")); }
    finally { setBusy(false); }
  }
  const open = () => run(async () => { setItems(await api("/api/admin/systems/items")); setSelected(new Set()); setReview(null); });
  const check = (ids) => run(async () => setReview(await post(api, "/api/admin/systems/review", { ids: [...ids] })));
  const download = () => run(async () => {
    const { raw } = await post(api, "/api/admin/systems/export", { ids: [...selected] });
    const name = `noyau-system-${new Date().toISOString().slice(0, 10)}.json`;
    await save(new Blob([raw], { type: "application/json" }), name);
    setSaved(name);
  });
  const leaveOut = (id) => {
    const next = new Set(selected); next.delete(id); setSelected(next);
    if (next.size) check(next); else setReview(null);
  };

  const groups = items ? GROUPS.map(([kind]) => [kind, items[kind] || []]).filter(([, list]) => list.length) : [];
  const doc = review?.document;
  const shown = doc ? [
    ...["agents", "skills", "automations", "facts"].flatMap((kind) => doc[kind].map((data, index) => ({ key: `${kind}-${index}`, kind, name: data.name || data.text, data }))),
  ] : [];
  return <section className="nysy-block" data-testid="system-export">
    <h4>{tr("systems.exportTitle")}</h4>
    <p className="nyim-lead">{tr("systems.exportLead")}</p>
    {error && <p className="nyim-error" role="alert">{error}</p>}
    {!items && <div className="nyim-actions"><button type="button" className="ghost" disabled={busy} onClick={open} data-testid="system-choose">{busy ? tr("common.loading") : tr("systems.choose")}</button></div>}
    {items && !review && <>
      {groups.length ? <Choices groups={groups} selected={selected} toggle={toggle} testid="system-export-group" /> : <p className="nyim-muted">{tr("systems.nothingToExport")}</p>}
      <div className="nyim-actions">
        <button type="button" className="primary" disabled={!selected.size || busy} onClick={() => check(selected)} data-testid="system-review">{tr("systems.review")}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => setItems(null)}>{tr("common.cancel")}</button>
      </div>
    </>}
    {items && review && <>
      {review.findings.length > 0 && <ul className="nysy-findings" data-testid="system-findings">
        {review.findings.map((finding, index) => <li key={index} className={finding.kind}>
          <span><b>{tr(FINDING[finding.kind])}</b><small>{[finding.name, finding.where, finding.excerpt].filter(Boolean).join(" · ")}</small></span>
          {finding.kind === "secret" && <button type="button" className="ghost" disabled={busy} onClick={() => leaveOut(finding.id)}>{tr("systems.leaveOut")}</button>}
        </li>)}
      </ul>}
      <p className="nyim-muted">{tr("systems.reviewHint")}</p>
      <div className="nysy-list">
        {shown.map((item) => <details key={item.key} className="nysy-item"><summary><span>{item.name}</span><small>{tr(LABEL[item.kind])}</small></summary><div><Content kind={item.kind} data={item.data} /></div></details>)}
        {(doc.connections.mcpServers.length > 0 || doc.connections.vaultEntries.length > 0) && <p className="nysy-note">{tr("systems.connectionsByName", [...doc.connections.mcpServers, ...doc.connections.vaultEntries].join(", "))}</p>}
        <details className="nysy-item"><summary><span>{tr("systems.wholeFile")}</span><small>JSON</small></summary><div><pre data-testid="system-raw">{JSON.stringify(doc, null, 2)}</pre></div></details>
      </div>
      {review.blocked && <p className="nyim-error" role="alert">{tr("systems.blocked")}</p>}
      {saved && <p className="nyim-done" role="status">{tr("systems.saved", saved)}</p>}
      <div className="nyim-actions">
        <button type="button" className="primary" disabled={review.blocked || busy} onClick={download} data-testid="system-save">{tr("systems.save")}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => { setReview(null); setSaved(""); }}>{tr("common.back")}</button>
      </div>
    </>}
  </section>;
}

function ImportSystem({ api, onOpenView }) {
  const input = useRef(null);
  const [raw, setRaw] = useState("");
  const [preview, setPreview] = useState(null);
  const [projectId, setProjectId] = useState("");
  const [mapping, setMapping] = useState({});
  const [selected, setSelected, toggle] = useSelection();
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(text, project, keep = null) {
    setBusy(true); setError("");
    try {
      const data = await post(api, "/api/admin/systems/preview", { raw: text, projectId: project });
      const usable = new Set(data.engines.map((engine) => engine.id));
      setRaw(text); setPreview(data); setProjectId(project); setResult(null);
      setSelected(new Set(data.items.filter((item) => (keep ? keep.has(item.id) : item.selected) && item.status !== "exists" && item.status !== "refused").map((item) => item.id)));
      if (!keep) setMapping(Object.fromEntries(data.items.filter((item) => item.kind === "agents" || item.kind === "automations").map((item) => {
        const source = item.kind === "agents" ? item.data : item.data.destination;
        const engine = usable.has(source.assistant) ? source.assistant : "";
        const known = data.engines.find((entry) => entry.id === engine);
        return [item.id, { engine, model: known && [...known.models, ...(known.aliases || [])].includes(source.model) ? source.model : "" }];
      })));
    } catch (failure) {
      setError(failure.message || tr("systems.readFailed"));
    } finally { setBusy(false); }
  }
  async function pick(file) {
    if (!file) return;
    if (file.size > MAX_FILE) { setError(tr("systems.tooLarge")); return; }
    await load(await file.text(), "");
  }
  async function apply() {
    setBusy(true); setError("");
    try { setResult(await post(api, "/api/admin/systems/apply", { raw, ids: [...selected], projectId, mapping })); }
    catch (failure) { setError(failure.message || tr("toolImport.importFailed")); }
    finally { setBusy(false); }
  }
  const close = () => { setRaw(""); setPreview(null); setResult(null); setError(""); setSelected(new Set()); };

  const chosen = (preview?.items || []).filter((item) => selected.has(item.id));
  const unmapped = chosen.some((item) => mapping[item.id] && !mapping[item.id].engine);
  const needsProject = !projectId && chosen.some((item) => item.kind === "facts");
  const groups = preview ? GROUPS.map(([kind]) => [kind, preview.items.filter((item) => item.kind === kind)]).filter(([, list]) => list.length) : [];
  const map = (id, patch) => setMapping((current) => ({ ...current, [id]: { ...current[id], ...patch } }));

  return <section className="nysy-block" data-testid="system-import">
    <h4>{tr("systems.importTitle")}</h4>
    <p className="nyim-lead">{tr("systems.importLead")}</p>
    {error && <p className="nyim-error" role="alert">{error}</p>}
    <input ref={input} type="file" hidden accept=".json,application/json" data-testid="system-file" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ""; }} />
    {!preview && <div className="nyim-actions"><button type="button" className="ghost" disabled={busy} onClick={() => input.current?.click()}>{busy ? tr("common.loading") : tr("systems.openFile")}</button></div>}
    {preview && result && <div data-testid="system-result" className="nysy-block">
      <p className="nyim-done" role="status">{trCount(result.created.length, "toolImport.importedOne", "toolImport.importedMany")}</p>
      {result.created.length > 0 && <ul className="nysy-findings">{result.created.map((item) => <li key={item.id}><span><b>{item.name}</b><small>{tr(LABEL[item.kind])}</small></span></li>)}</ul>}
      {result.created.some((item) => item.kind === "automations") && <p className="nyim-muted">{tr("toolImport.automationsPaused")}</p>}
      {result.skipped.length > 0 && <p className="nyim-muted">{trCount(result.skipped.length, "toolImport.skippedOne", "toolImport.skippedMany")}</p>}
      {result.failed.length > 0 && <div className="nyim-error" role="alert"><strong>{trCount(result.failed.length, "toolImport.failedOne", "toolImport.failedMany")}</strong><ul>{result.failed.map((item) => <li key={item.id}>{item.name}: {item.error}</li>)}</ul></div>}
      <div className="nyim-actions">
        {result.created.some((item) => item.kind === "agents") && <button type="button" className="ghost" onClick={() => onOpenView?.("dashboard")}>{tr("systems.seeAgents")}</button>}
        <button type="button" className="ghost" onClick={close}>{tr("systems.closeFile")}</button>
      </div>
    </div>}
    {preview && !result && <>
      <div className="nysy-target"><span>{tr("systems.targetProject")}</span>
        <MenuSelect value={projectId} label={tr("systems.targetProject")} disabled={busy} onChange={(value) => void load(raw, value, selected)} options={[{ value: "", label: tr("systems.noProject") }, ...preview.projects.map((project) => ({ value: project.id, label: project.name }))]} />
      </div>
      {preview.connections.length > 0 && <ul className="nysy-findings" data-testid="system-connections">
        {preview.connections.map((item) => <li key={`${item.kind}-${item.name}`} className={item.present ? "" : "email"}><span><b>{item.name}</b><small>{tr(item.kind === "mcpServer" ? "toolImport.mcpServers" : "systems.vaultEntries")}</small></span><em className={`nyim-status ${item.present ? "new" : "conflict"}`}>{item.present ? tr("systems.alreadyHere") : tr("systems.toConnect")}</em></li>)}
      </ul>}
      {groups.map(([kind, items]) => <fieldset key={kind} className="nyim-group" data-testid={`system-import-group-${kind}`}>
        <legend><span>{tr(LABEL[kind])} <small>{items.length}</small></span></legend>
        {kind === "agents" && <p className="nyim-muted nyim-hint">{tr("systems.agentsHint")}</p>}
        {items.map((item) => {
          const engine = preview.engines.find((entry) => entry.id === mapping[item.id]?.engine);
          const wanted = item.data.assistant || item.data.destination?.assistant;
          return <div key={item.id} className="nysy-arrival">
            <label className={`nyim-row ${item.status}`}>
              <input type="checkbox" checked={selected.has(item.id)} disabled={item.status === "exists" || item.status === "refused"} onChange={() => toggle(item.id)} />
              <span className="nyim-row-text"><b title={item.name}>{item.name}</b></span>
              <span className={`nyim-status ${item.status}`}>{tr(STATUS[item.status])}</span>
            </label>
            <div className="nysy-extra">
              {item.data.fullAccess && <p className="nysy-note">{tr("systems.hadFullAccess")}</p>}
              {item.status === "refused" && <p className="nysy-removed">{tr("systems.refusedSkill")}</p>}
              {(item.data.removed?.length > 0 || item.data.refusedSkills?.length > 0 || item.data.skills?.some((skill) => skill.removed?.length)) && <p className="nysy-removed" data-testid="system-removed">{tr("systems.removedRights")}</p>}
              {mapping[item.id] && item.status !== "exists" && <div className="nysy-mapping">
                <MenuSelect value={mapping[item.id].engine} label={tr("systems.engine")} onChange={(value) => map(item.id, { engine: value, model: "" })}
                  options={[...(mapping[item.id].engine ? [] : [{ value: "", label: tr("systems.engineMissing", ENGINES[wanted] || wanted) }]), ...preview.engines.map((entry) => ({ value: entry.id, label: ENGINES[entry.id] || entry.id }))]} />
                <MenuSelect value={mapping[item.id].model} label={tr("systems.model")} disabled={!engine} onChange={(value) => map(item.id, { model: value })}
                  options={[{ value: "", label: tr("systems.defaultModel") }, ...[...new Set([...(mapping[item.id].model ? [mapping[item.id].model] : []), ...(engine?.models || [])])].map((model) => ({ value: model, label: model }))]} />
              </div>}
              <details className="nysy-item"><summary><span>{tr("systems.showContent")}</span></summary><div><Content kind={item.kind} data={item.data} /></div></details>
            </div>
          </div>;
        })}
      </fieldset>)}
      {unmapped && <p className="nyim-muted">{tr("systems.chooseEngine")}</p>}
      {needsProject && <p className="nyim-muted">{tr("systems.factsNeedProject")}</p>}
      <div className="nyim-actions">
        <button type="button" className="primary" disabled={!selected.size || busy || unmapped || needsProject} onClick={apply} data-testid="system-apply">{busy ? tr("admin.importing") : trCount(selected.size, "toolImport.importOne", "toolImport.importMany")}</button>
        <button type="button" className="ghost" disabled={busy} onClick={close}>{tr("systems.closeFile")}</button>
      </div>
    </>}
  </section>;
}

export default function SystemsPanel({ api, onOpenView, save = saveBlob }) {
  return <div className="nyim nysy" data-testid="systems">
    <ExportSystem api={api} save={save} />
    <ImportSystem api={api} onOpenView={onOpenView} />
  </div>;
}
