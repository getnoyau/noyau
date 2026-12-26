// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./api-access.css";
import "./gateway.css";
import { tr, LOCALE, trKey } from "./i18n.js";
import { RefusedSaves, useRefusedSaves, useStillOpen } from "./ui/refused-saves.jsx";
import { keepsStoredKey } from "../../../packages/shared/stored-key.js";

const LIFETIMES = [[30, trKey("api.30Days")], [90, trKey("misc.90Days")], [365, trKey("misc.1Year")], [7, trKey("api.7Days")], [0, trKey("common.noExpiry")]];
const KINDS = [["ollama", "Ollama"], ["openai", trKey("api.openaiCompatibleApi")]];
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");
const when = (ms) => (ms ? new Date(ms).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const num = (value) => Number(value || 0).toLocaleString(LOCALE);
const money = (value) => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const limitText = (value, unit) => (value === null || value === undefined ? tr("gateway.unlimited") : `${num(value)} ${tr(unit)}`);
const parseModels = (text) => { const list = String(text || "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean); return list.length ? list : null; };
const parseLimit = (text) => (String(text ?? "").trim() === "" ? null : Math.max(0, Math.floor(Number(text) || 0)));

// Ready-to-copy configs: the key stays in an environment variable, never in the file.
export function gatewaySnippets(origin, model = "<model>", key = "") {
  const base = `${origin}/v1`;
  const secret = key || "$NOYAU_API_KEY";
  return [
    { id: "opencode", label: "OpenCode", language: "json", text: JSON.stringify({ $schema: "https://opencode.ai/config.json", provider: { noyau: { npm: "@ai-sdk/openai-compatible", name: "Noyau", options: { baseURL: base, apiKey: "{env:NOYAU_API_KEY}" }, models: { [model]: { name: model } } } } }, null, 2) },
    { id: "continue", label: "Continue", language: "yaml", text: `models:\n  - name: ${model} (Noyau)\n    provider: openai\n    model: ${model}\n    apiBase: ${base}\n    apiKey: \${{ secrets.NOYAU_API_KEY }}\n    roles: [chat, edit, apply]` },
    { id: "cline", label: "Cline", language: "text", text: `${tr("common.provider")} : OpenAI Compatible\nBase URL : ${base}\nAPI Key : ${tr("gateway.nyKey")}\nModel ID : ${model}` },
    { id: "aider", label: "Aider", language: "bash", text: `export OPENAI_API_BASE=${base}\nexport OPENAI_API_KEY=${secret}\naider --model openai/${model}` },
    { id: "curl", label: "curl", language: "bash", text: `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer ${secret}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "${model}", "stream": true, "messages": [{"role": "user", "content": "Bonjour"}]}'` },
    { id: "env", label: tr("common.variable"), language: "bash", text: `export NOYAU_API_KEY=${key || "ny_..."}` },
  ];
}

function CopyButton({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); }
  }
  return <button type="button" className="nya-ghost" onClick={copy}>{done ? tr("common.copied") : tr(label)}</button>;
}

function Tabs({ items, active, onChange, label }) {
  return <div className="nya-tabs" role="tablist" aria-label={label}>
    {items.map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={active === id} className={active === id ? "active" : ""} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}

function Snippets({ origin, models, secret }) {
  const [model, setModel] = useState(models[0] || "");
  useEffect(() => { if (!models.includes(model)) setModel(models[0] || ""); }, [models.join("|")]);
  const snippets = gatewaySnippets(origin, model || "<model>", secret);
  const [active, setActive] = useState(snippets[0].id);
  const current = snippets.find((snippet) => snippet.id === active) || snippets[0];
  return <div className="nya-snippets nyg-snippets">
    <div className="nyg-row">
      <label className="nya-field nyg-grow"><span>{tr("gateway.baseUrl")}</span><div className="nya-code"><code>{`${origin}/v1`}</code><CopyButton text={`${origin}/v1`} /></div></label>
      {models.length > 0 && <label className="nya-field"><span>{tr("common.model")}</span><select value={model} onChange={(event) => setModel(event.target.value)}>{models.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>}
    </div>
    <Tabs items={snippets.map((snippet) => [snippet.id, snippet.label])} active={current.id} onChange={setActive} label={tr("common.tool")} />
    <div className="nya-code"><pre>{current.text}</pre><CopyButton text={current.text} /></div>
  </div>;
}

function Keys({ api, status, origin }) {
  const [keys, setKeys] = useState([]);
  const [form, setForm] = useState(null);
  const [created, setCreated] = useState(null);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setKeys((await api("/api/gateway/keys")).keys || []); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  async function create(event) {
    event.preventDefault();
    try {
      const key = await api("/api/gateway/keys", { method: "POST", body: JSON.stringify({ name: form.name, days: Number(form.days) }) });
      setCreated(key); setForm(null); await load();
    } catch (failure) { setError(failure.message); }
  }
  async function revoke(id) {
    if (confirm !== id) return setConfirm(id);
    try { await api(`/api/gateway/keys/${encodeURIComponent(id)}`, { method: "DELETE" }); setConfirm(""); if (created?.id === id) setCreated(null); await load(); } catch (failure) { setError(failure.message); }
  }
  const models = (status?.models || []).map((model) => model.id);
  return <div className="nyg-stack">
    <div className="nya-head">
      <div><strong>{tr("gateway.myKeys")}</strong><small>{tr("gateway.oneNyKeyPerTool")}</small></div>
      {!form && <button type="button" className="nya-primary" onClick={() => { setCreated(null); setForm({ name: "", days: 90 }); }}>{tr("gateway.newKey")}</button>}
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {form && <form className="nya-form" onSubmit={create}>
      <div className="nyg-row">
        <label className="nya-field nyg-grow"><span>{tr("common.name")}</span><input aria-label={tr("common.name")} value={form.name} maxLength={60} required placeholder={tr("gateway.laptopOpencode")} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="nya-field"><span>{tr("common.valid")}</span><select aria-label={tr("common.valid")} value={form.days} onChange={(event) => setForm({ ...form, days: event.target.value })}>{LIFETIMES.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}</select></label>
      </div>
      <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setForm(null)}>{tr("common.cancel")}</button><button type="submit" className="nya-primary" disabled={!form.name.trim()}>{tr("gateway.createKey")}</button></div>
    </form>}
    {created?.key && <div className="nya-reveal" role="status">
      <p><b>{tr("gateway.copyKeyNow")}</b> {tr("gateway.noyauOnlyKeepsFingerprintWont")}</p>
      <div className="nya-code nya-secret"><code>{created.key}</code><CopyButton text={created.key} label={trKey("misc.copyKey")} /></div>
      <Snippets origin={origin} models={models} secret={created.key} />
      <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setCreated(null)}>{tr("gateway.iCopiedKey")}</button></div>
    </div>}
    <div className="nya-list">
      {keys.length === 0 && <p className="nyg-empty">{tr("gateway.noKeysYet")}</p>}
      {keys.map((key) => <div key={key.id} className={`nya-token${key.expired ? " expired" : ""}`}>
        <div className="nya-token-main">
          <strong>{key.name} <span className="nya-pill">{key.prefix}</span>{key.expired && <span className="nya-pill">{tr("gateway.expired")}</span>}</strong>
          <small>{tr("gateway.createdDatePrefix")} {day(key.createdAt)} · {key.expiresAt ? `${key.expired ? tr("gateway.expiredDatePrefix") : tr("gateway.expires")} ${day(key.expiresAt)}` : tr("common.noExpiry")} · {key.lastUsedAt ? `${tr("gateway.used")} ${when(key.lastUsedAt)}` : tr("gateway.neverUsed")}</small>
        </div>
        <button type="button" className={`nya-danger${confirm === key.id ? " confirm" : ""}`} onClick={() => revoke(key.id)} onBlur={() => setConfirm("")}>{confirm === key.id ? tr("common.confirmRevocation") : tr("common.revoke")}</button>
      </div>)}
    </div>
  </div>;
}

// API-equivalent cost; "≈" and a tooltip when it relies on an estimated price.
function Cost({ value, estimated, from = [] }) {
  if (value === null || value === undefined) return "—";
  const text = value > 0 && value < 0.01 ? `< ${money(0.01)}` : money(value);
  if (!estimated) return text;
  const title = tr("gateway.includesEstimatesNoKnownPricing", from.join(", "));
  return <span className="nyg-estimate" title={title} aria-label={`${text}, ${title}`}>≈ {text}</span>;
}

function UsageTable({ title, rows }) {
  if (!rows?.length) return null;
  return <div className="nyg-table" role="table" aria-label={title}>
    <div className="nyg-tr nyg-th" role="row"><span role="columnheader">{title}</span><span role="columnheader">{tr("gateway.requests")}</span><span role="columnheader">{tr("common.tokens")}</span><span role="columnheader">{tr("gateway.errors")}</span><span role="columnheader">{tr("common.cost")}</span></div>
    {rows.map((row) => <div key={row.id} className="nyg-tr" role="row"><span role="cell">{row.label}</span><span role="cell">{num(row.requests)}</span><span role="cell">{num(row.totalTokens)}</span><span role="cell">{num(row.errors)}</span><span role="cell"><Cost value={row.cost} estimated={row.estimated} from={row.estimatedFrom}/></span></div>)}
  </div>;
}

function Usage({ api, admin, profiles }) {
  const [days, setDays] = useState(7);
  const [scope, setScope] = useState("me");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const url = scope === "me" ? `/api/gateway/usage?days=${days}` : `/api/gateway/admin/usage?days=${days}${scope === "all" ? "" : `&profile=${encodeURIComponent(scope)}`}`;
    api(url).then((result) => { if (live) { setData(result); setError(""); } }, (failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [api, days, scope]);
  const totals = data?.totals;
  return <div className="nyg-stack">
    <div className="nyg-row">
      <label className="nya-field"><span>{tr("common.period")}</span><select aria-label={tr("common.period")} value={days} onChange={(event) => setDays(Number(event.target.value))}>{[[1, "Today"], [7, "7 days"], [30, "30 days"], [90, "90 days"]].map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}</select></label>
      {admin && <label className="nya-field"><span>{tr("common.account")}</span><select aria-label={tr("common.account")} value={scope} onChange={(event) => setScope(event.target.value)}><option value="me">{tr("common.me")}</option><option value="all">{tr("common.everyone")}</option>{profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>}
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {totals && <div className="nyg-stats">
      {[[trKey("gateway.requests"), totals.requests], [trKey("misc.tokensSent"), totals.promptTokens], [trKey("misc.tokensReceived"), totals.completionTokens], [trKey("gateway.errors"), totals.errors]].map(([label, value]) => <div key={label} className="nyg-stat"><small>{tr(label)}</small><b>{num(value)}</b></div>)}
      {totals.cost !== null && totals.cost !== undefined && <div className="nyg-stat"><small>{tr("common.apiEquivalentCost")}</small><b><Cost value={totals.cost} estimated={totals.estimated} from={totals.estimatedFrom}/></b>{totals.estimated && <small>{tr("gateway.includesEstimatedPricing")}</small>}</div>}
    </div>}
    {totals?.requests === 0 && <p className="nyg-empty">{tr("gateway.noCallsPeriod")}</p>}
    <UsageTable title={tr("common.account")} rows={data?.byProfile} />
    <UsageTable title={tr("common.model")} rows={data?.byModel} />
    <UsageTable title={tr("gateway.key")} rows={data?.byKey} />
    {data?.recent?.length > 0 && <details className="nyg-recent"><summary>{tr("gateway.recentCalls")}</summary>
      <ul>{data.recent.map((entry) => <li key={entry.id || `${entry.at}-${entry.keyId}`} className={entry.status >= 400 || entry.error ? "error" : ""}>
        <span>{when(entry.at)}</span><span>{entry.model || "—"}</span><span>{scope === "me" ? entry.keyName : `${entry.profileName} · ${entry.keyName}`}</span>
        <span>{entry.error ? entry.error : `${num(entry.totalTokens)} ${tr("gateway.tokens")}${entry.estimated ? " ≈" : ""}`}</span><span>{(entry.durationMs / 1000).toFixed(1)} s</span>
      </li>)}</ul>
    </details>}
  </div>;
}

function ProviderForm({ api, initial, onDone, onCancel, refused }) {
  const stillOpen = useStillOpen();
  const [form, setForm] = useState(() => ({ name: initial?.name || "", kind: initial?.kind || "ollama", baseUrl: initial?.baseUrl || "http://127.0.0.1:11434", prefix: initial?.prefix || "", timeoutMs: initial?.timeoutMs || 300_000, apiKey: "" }));
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const payload = () => ({ name: form.name, kind: form.kind, baseUrl: form.baseUrl, prefix: form.prefix, timeoutMs: Number(form.timeoutMs), ...(form.apiKey ? { apiKey: form.apiKey } : {}) });
  async function test() {
    setBusy(true); setError("");
    try { setResult(await api("/api/gateway/admin/providers/test", { method: "POST", body: JSON.stringify({ ...payload(), ...(initial ? { id: initial.id } : {}) }) })); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  async function save(event) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const body = { ...payload(), ...(result?.ok && !initial ? { models: result.models } : {}) };
      await api(initial ? `/api/gateway/admin/providers/${encodeURIComponent(initial.id)}` : "/api/gateway/admin/providers", { method: initial ? "PATCH" : "POST", body: JSON.stringify(body) });
      refused.settle(initial?.id || "new");
      onDone();
    } catch (failure) {
      if (stillOpen.current) setError(failure.message);
      else refused.add({ id: initial?.id || "new", name: form.name, reason: failure.message, secrets: [form.apiKey] });
    } finally { setBusy(false); }
  }
  const set = (patch) => { setForm({ ...form, ...patch }); setResult(null); };
  return <form className="nya-form" onSubmit={save} aria-label={tr("common.provider")}>
    <div className="nyg-row">
      <label className="nya-field nyg-grow"><span>{tr("common.name")}</span><input aria-label={tr("gateway.providerName")} value={form.name} required maxLength={60} placeholder="Atlas" onChange={(event) => set({ name: event.target.value })} /></label>
      <label className="nya-field"><span>{tr("common.type")}</span><select aria-label={tr("common.type")} value={form.kind} onChange={(event) => set({ kind: event.target.value, baseUrl: event.target.value === "ollama" && !form.baseUrl ? "http://127.0.0.1:11434" : form.baseUrl })}>{KINDS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select></label>
    </div>
    <label className="nya-field"><span>{tr("common.address")}</span><input aria-label={tr("common.address")} value={form.baseUrl} required inputMode="url" placeholder={form.kind === "ollama" ? "http://127.0.0.1:11434" : "http://10.0.0.5:8000/v1"} onChange={(event) => set({ baseUrl: event.target.value })} /><small>{form.kind === "ollama" ? tr("gateway.ollamaRootWithoutV1") : tr("gateway.urlServingModelsChatCompletions")}</small></label>
    <label className="nya-field"><span>{tr("gateway.upstreamApiKey")}</span><input aria-label={tr("gateway.upstreamApiKey")} type="password" autoComplete="off" value={form.apiKey} placeholder={initial?.hasApiKey ? (keepsStoredKey(initial.baseUrl, form.baseUrl) ? tr("gateway.savedLeaveEmptyKeep") : tr("common.keyAgainNewAddress")) : tr("gateway.optionalFeminine")} onChange={(event) => set({ apiKey: event.target.value })} /><small>{tr("gateway.encryptedServerNeverSentBack")}</small></label>
    <div className="nyg-row">
      <label className="nya-field"><span>{tr("gateway.modelPrefix")}</span><input aria-label={tr("gateway.modelPrefix")} value={form.prefix} placeholder="atlas/" maxLength={32} onChange={(event) => set({ prefix: event.target.value })} /></label>
      <label className="nya-field"><span>{tr("gateway.timeoutS")}</span><input aria-label={tr("gateway.timeout")} type="number" min={5} max={1800} value={Math.round(form.timeoutMs / 1000)} onChange={(event) => set({ timeoutMs: Number(event.target.value) * 1000 })} /></label>
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {result && <p className={result.ok ? "nyg-ok" : "nya-error"} role="status">{result.ok ? `${tr("gateway.connectionSuccessful")} · ${result.models.length} ${tr("gateway.models")} · ${result.latencyMs} ms` : result.error}</p>}
    <div className="nya-actions"><button type="button" className="nya-ghost" onClick={onCancel}>{tr("common.cancel")}</button><button type="button" className="nya-ghost" disabled={busy || !form.baseUrl} onClick={test}>{tr("gateway.testConnection")}</button><button type="submit" className="nya-primary" disabled={busy || !form.name.trim()}>{tr("common.save")}</button></div>
  </form>;
}

function Providers({ api, overview, reload }) {
  const [editing, setEditing] = useState(null);
  const refused = useRefusedSaves();
  const closeForm = (id) => setEditing((current) => (current === id ? null : current));
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const run = async (work) => { try { await work(); setError(""); await reload(); } catch (failure) { setError(failure.message); } };
  const patch = (provider, body) => run(() => api(`/api/gateway/admin/providers/${encodeURIComponent(provider.id)}`, { method: "PATCH", body: JSON.stringify(body) }));
  const toggleModel = (provider, id) => patch(provider, { models: provider.models.map((model) => (model.id === id ? { ...model, enabled: !model.enabled } : model)) });
  return <div className="nyg-stack">
    <div className="nya-head">
      <div><strong>{tr("gateway.upstreamProviders")}</strong><small>{tr("gateway.localOllamaAnyOpenaiCompatible")}</small></div>
      {!editing && <button type="button" className="nya-primary" onClick={() => setEditing("new")}>{tr("gateway.addProvider")}</button>}
    </div>
    <RefusedSaves saves={refused} />
    {error && <p className="nya-error" role="alert">{error}</p>}
    {editing === "new" && <ProviderForm api={api} refused={refused} onCancel={() => setEditing(null)} onDone={() => { closeForm("new"); reload(); }} />}
    {overview.providers.length === 0 && editing !== "new" && <p className="nyg-empty">{tr("gateway.noProviderYetAddOllama")}</p>}
    {overview.providers.map((provider) => editing === provider.id
      ? <ProviderForm key={provider.id} api={api} refused={refused} initial={provider} onCancel={() => setEditing(null)} onDone={() => { closeForm(provider.id); reload(); }} />
      : <article key={provider.id} className={`nyg-provider${provider.enabled ? "" : " off"}`} aria-label={provider.name}>
        <header>
          <div className="nya-token-main"><strong>{provider.name} <span className="nya-pill">{provider.virtual ? tr("gateway.noyauEngine") : KINDS.find(([id]) => id === provider.kind)?.[1]}</span>{provider.hasApiKey && <span className="nya-pill">{tr("common.keySaved")}</span>}{provider.prefix && <span className="nya-pill">{provider.prefix}</span>}</strong><small>{provider.virtual ? tr("gateway.configuredAdministrationEngines") : provider.baseUrl}</small></div>
          <label className="nyg-switch"><input type="checkbox" checked={provider.enabled} aria-label={`${tr("common.enable")} ${provider.name}`} onChange={() => patch(provider, { enabled: !provider.enabled })} /><span>{provider.enabled ? tr("common.active") : tr("common.off")}</span></label>
        </header>
        <div className="nyg-models">
          {provider.models.length === 0 && <small>{tr("gateway.noModelsImported")}</small>}
          {provider.models.map((model) => <label key={model.id} className={model.enabled ? "on" : ""}><input type="checkbox" checked={model.enabled} disabled={provider.virtual} onChange={() => toggleModel(provider, model.id)} />{provider.prefix}{model.id}</label>)}
        </div>
        <div className="nya-actions">
          <button type="button" className="nya-ghost" onClick={() => run(() => api(`/api/gateway/admin/providers/${encodeURIComponent(provider.id)}/import`, { method: "POST" }))}>{tr("gateway.importModels")}</button>
          {!provider.virtual && <button type="button" className="nya-ghost" onClick={() => setEditing(provider.id)}>{tr("common.edit")}</button>}
          {!provider.virtual && <button type="button" className={`nya-danger${confirm === provider.id ? " confirm" : ""}`} onBlur={() => setConfirm("")} onClick={() => (confirm === provider.id ? run(() => api(`/api/gateway/admin/providers/${encodeURIComponent(provider.id)}`, { method: "DELETE" })) : setConfirm(provider.id))}>{confirm === provider.id ? tr("common.confirmDeletion") : tr("common.delete")}</button>}
        </div>
      </article>)}
  </div>;
}

function RuleFields({ rule, onChange, inherit = false, models }) {
  const field = (key) => (rule[key] === undefined ? "" : rule[key] === null ? "" : key === "models" ? rule[key].join(", ") : String(rule[key]));
  const set = (key, text) => {
    const next = { ...rule };
    if (inherit && String(text).trim() === "") delete next[key];
    else next[key] = key === "models" ? parseModels(text) : parseLimit(text);
    onChange(next);
  };
  const empty = inherit ? tr("gateway.inheritedRole") : null;
  return <div className="nyg-rule">
    <label className="nya-field nyg-grow"><span>{tr("gateway.allowedModels")}</span><input list="nyg-models" value={field("models")} placeholder={empty || tr("gateway.allModels")} onChange={(event) => set("models", event.target.value)} /><datalist id="nyg-models">{models.map((id) => <option key={id} value={id} />)}</datalist></label>
    <label className="nya-field"><span>{tr("gateway.requestsMinute")}</span><input type="number" min={0} value={field("rpm")} placeholder={empty || tr("gateway.unlimited")} onChange={(event) => set("rpm", event.target.value)} /></label>
    <label className="nya-field"><span>{tr("gateway.tokensDay")}</span><input type="number" min={0} step={1000} value={field("tokensPerDay")} placeholder={empty || tr("gateway.unlimited")} onChange={(event) => set("tokensPerDay", event.target.value)} /></label>
  </div>;
}

function Rules({ api, overview, reload }) {
  const [draft, setDraft] = useState(overview.policy);
  const [picked, setPicked] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(overview.policy), [overview.policy]);
  const models = overview.models.map((model) => model.id);
  const people = overview.profiles.filter((profile) => !draft.profiles[profile.id]);
  async function save(next = draft) {
    try { const policy = await api("/api/gateway/admin/policy", { method: "PUT", body: JSON.stringify(next) }); setDraft(policy); setError(""); setSaved(true); setTimeout(() => setSaved(false), 1600); await reload(); } catch (failure) { setError(failure.message); }
  }
  const [confirmKey, setConfirmKey] = useState("");
  async function revokeKey(id) {
    try { await api(`/api/gateway/admin/keys/${encodeURIComponent(id)}`, { method: "DELETE" }); setConfirmKey(""); await reload(); } catch (failure) { setError(failure.message); }
  }
  const nameOf = (id) => overview.profiles.find((profile) => profile.id === id)?.name || id;
  return <div className="nyg-stack">
    <article className="nyg-provider">
      <header>
        <div className="nya-token-main"><strong>{tr("common.modelGateway")}</strong><small>{tr("gateway.whenOffV1Answers503")}</small></div>
        <label className="nyg-switch"><input type="checkbox" aria-label={tr("gateway.enableGateway")} checked={draft.enabled} onChange={() => save({ ...draft, enabled: !draft.enabled })} /><span>{draft.enabled ? tr("common.on") : tr("gateway.offFeminine")}</span></label>
      </header>
      <label className="nya-field nya-narrow"><span>{tr("gateway.maximumRequestSizeMb")}</span><input type="number" min={1} max={64} value={draft.maxBodyMb} onChange={(event) => setDraft({ ...draft, maxBodyMb: Number(event.target.value) })} /></label>
    </article>
    {[["admin", "Administrators"], ["user", "Users"]].map(([role, label]) => <article key={role} className="nyg-provider" aria-label={tr(label)}>
      <strong>{tr(label)}</strong>
      <RuleFields rule={draft.roles[role]} models={models} onChange={(rule) => setDraft({ ...draft, roles: { ...draft.roles, [role]: rule } })} />
    </article>)}
    <article className="nyg-provider">
      <div className="nya-token-main"><strong>{tr("gateway.perAccountExceptions")}</strong><small>{tr("gateway.emptyFieldUsesRolesRule")}</small></div>
      {Object.entries(draft.profiles).map(([id, rule]) => <div key={id} className="nyg-override">
        <div className="nyg-row"><b className="nyg-grow">{nameOf(id)}</b><button type="button" className="nya-danger" onClick={() => { const profiles = { ...draft.profiles }; delete profiles[id]; setDraft({ ...draft, profiles }); }}>{tr("common.remove")}</button></div>
        <RuleFields inherit rule={rule} models={models} onChange={(next) => setDraft({ ...draft, profiles: { ...draft.profiles, [id]: next } })} />
      </div>)}
      {people.length > 0 && <div className="nyg-row">
        <select aria-label={tr("gateway.accountConfigure")} value={picked} onChange={(event) => setPicked(event.target.value)}><option value="">{tr("gateway.chooseAccount")}</option>{people.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select>
        <button type="button" className="nya-ghost" disabled={!picked} onClick={() => { setDraft({ ...draft, profiles: { ...draft.profiles, [picked]: {} } }); setPicked(""); }}>{tr("gateway.addException")}</button>
      </div>}
    </article>
    {overview.keys.length > 0 && <article className="nyg-provider" aria-label={tr("gateway.keysAllAccounts")}>
      <strong>{tr("gateway.keysAllAccounts")}</strong>
      <div className="nya-list">{overview.keys.map((key) => <div key={key.id} className={`nya-token${key.expired ? " expired" : ""}`}>
        <div className="nya-token-main"><strong>{key.name} <span className="nya-pill">{key.prefix}</span></strong><small>{key.profileName} · {key.lastUsedAt ? `${tr("gateway.used")} ${when(key.lastUsedAt)}` : tr("gateway.neverUsed")}</small></div>
        <button type="button" className={`nya-danger${confirmKey === key.id ? " confirm" : ""}`} onBlur={() => setConfirmKey("")} onClick={() => (confirmKey === key.id ? revokeKey(key.id) : setConfirmKey(key.id))}>{confirmKey === key.id ? tr("common.confirmRevocation") : tr("common.revoke")}</button>
      </div>)}</div>
    </article>}
    {error && <p className="nya-error" role="alert">{error}</p>}
    <div className="nya-actions">{saved && <span className="nyg-ok" role="status">{tr("common.saved")}</span>}<button type="button" className="nya-primary" onClick={() => save()}>{tr("gateway.saveRules")}</button></div>
  </div>;
}

export default function GatewaySettings({ api, isAdmin = false, origin = typeof location !== "undefined" ? location.origin : "" }) {
  const [tab, setTab] = useState("keys");
  const [status, setStatus] = useState(null);
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState("");
  const loadStatus = useCallback(async () => {
    try { const value = await api("/api/gateway/status"); setStatus({ ...value, models: Array.isArray(value?.models) ? value.models : [] }); } catch (failure) { setError(failure.message); }
  }, [api]);
  const loadOverview = useCallback(async () => {
    if (!isAdmin) return;
    try { const value = await api("/api/gateway/admin/overview"); setOverview({ ...value, providers: value?.providers || [], models: value?.models || [], keys: value?.keys || [] }); } catch (failure) { setError(failure.message); }
  }, [api, isAdmin]);
  const reload = useCallback(() => Promise.all([loadStatus(), loadOverview()]), [loadStatus, loadOverview]);
  useEffect(() => { reload(); }, [reload]);
  const tabs = [["keys", tr("gateway.myKeys")], ["usage", tr("gateway.usage")], ["help", tr("gateway.connectTool")], ...(isAdmin ? [["providers", tr("gateway.providers")], ["rules", tr("gateway.rulesLimits")]] : [])];
  const rule = status?.rule;
  return <div className="panel nya nyg">
    {status && !status.enabled && <p className="nyg-banner" role="note">{isAdmin ? tr("gateway.gatewayOffAddProviderThen") : tr("gateway.administratorHasTurnedGatewayOff")}</p>}
    {status && <div className="nyg-summary">
      <span><small>{tr("gateway.availableModels")}</small><b>{status.models.length}</b></span>
      <span><small>{tr("gateway.tokensToday")}</small><b>{num(status.tokensToday)}{rule?.tokensPerDay ? ` / ${num(rule.tokensPerDay)}` : ""}</b></span>
      <span><small>{tr("common.limit")}</small><b>{limitText(rule?.rpm, "req./min")}</b></span>
    </div>}
    {error && <p className="nya-error" role="alert">{error}</p>}
    <Tabs items={tabs} active={tab} onChange={setTab} label={tr("gateway.gateway")} />
    {tab === "keys" && <Keys api={api} status={status} origin={origin} />}
    {tab === "usage" && <Usage api={api} admin={isAdmin} profiles={overview?.profiles || []} />}
    {tab === "help" && <div className="nyg-stack">
      <div className="nya-head"><div><strong>{tr("gateway.connectTool")}</strong><small>{tr("gateway.gatewaySpeaksOpenaiFormatV1")}</small></div></div>
      <Snippets origin={origin} models={(status?.models || []).map((model) => model.id)} />
      {status?.models?.length > 0 && <ul className="nyg-model-list" aria-label={tr("gateway.availableModels")}>{status.models.map((model) => <li key={model.id}><code>{model.id}</code><small>{model.provider}</small></li>)}</ul>}
    </div>}
    {tab === "providers" && overview && <Providers api={api} overview={overview} reload={reload} />}
    {tab === "rules" && overview && <Rules api={api} overview={overview} reload={reload} />}
  </div>;
}
