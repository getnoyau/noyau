// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./api-access.css";
import "./gateway.css";
import { tr, LOCALE } from "./i18n.js";

const LIFETIMES = [[30, "30 jours"], [90, "90 jours"], [365, "1 an"], [7, "7 jours"], [0, "Sans expiration"]];
const KINDS = [["ollama", "Ollama"], ["openai", "API compatible OpenAI"]];
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" }) : "");
const when = (ms) => (ms ? new Date(ms).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const num = (value) => Number(value || 0).toLocaleString(LOCALE);
const money = (value) => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const limitText = (value, unit) => (value === null || value === undefined ? tr("Illimité") : `${num(value)} ${tr(unit)}`);
const parseModels = (text) => { const list = String(text || "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean); return list.length ? list : null; };
const parseLimit = (text) => (String(text ?? "").trim() === "" ? null : Math.max(0, Math.floor(Number(text) || 0)));

// Configurations prêtes à copier : la clé reste dans une variable d'environnement, jamais dans le fichier.
export function gatewaySnippets(origin, model = "<modèle>", key = "") {
  const base = `${origin}/v1`;
  const secret = key || "$NOYAU_API_KEY";
  return [
    { id: "opencode", label: "OpenCode", language: "json", text: JSON.stringify({ $schema: "https://opencode.ai/config.json", provider: { noyau: { npm: "@ai-sdk/openai-compatible", name: "Noyau", options: { baseURL: base, apiKey: "{env:NOYAU_API_KEY}" }, models: { [model]: { name: model } } } } }, null, 2) },
    { id: "continue", label: "Continue", language: "yaml", text: `models:\n  - name: ${model} (Noyau)\n    provider: openai\n    model: ${model}\n    apiBase: ${base}\n    apiKey: \${{ secrets.NOYAU_API_KEY }}\n    roles: [chat, edit, apply]` },
    { id: "cline", label: "Cline", language: "text", text: `${tr("Fournisseur")} : OpenAI Compatible\nBase URL : ${base}\nAPI Key : ${tr("ta clé ny_")}\nModel ID : ${model}` },
    { id: "aider", label: "Aider", language: "bash", text: `export OPENAI_API_BASE=${base}\nexport OPENAI_API_KEY=${secret}\naider --model openai/${model}` },
    { id: "curl", label: "curl", language: "bash", text: `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer ${secret}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "${model}", "stream": true, "messages": [{"role": "user", "content": "Bonjour"}]}'` },
    { id: "env", label: tr("Variable"), language: "bash", text: `export NOYAU_API_KEY=${key || "ny_..."}` },
  ];
}

function CopyButton({ text, label = "Copier" }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); }
  }
  return <button type="button" className="nya-ghost" onClick={copy}>{done ? tr("Copié") : tr(label)}</button>;
}

function Tabs({ items, active, onChange, label }) {
  return <div className="nya-tabs" role="tablist" aria-label={label}>
    {items.map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={active === id} className={active === id ? "active" : ""} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}

function Snippets({ origin, models, secret }) {
  const [model, setModel] = useState(models[0] || "");
  useEffect(() => { if (!models.includes(model)) setModel(models[0] || ""); }, [models.join("|")]);
  const snippets = gatewaySnippets(origin, model || "<modèle>", secret);
  const [active, setActive] = useState(snippets[0].id);
  const current = snippets.find((snippet) => snippet.id === active) || snippets[0];
  return <div className="nya-snippets nyg-snippets">
    <div className="nyg-row">
      <label className="nya-field nyg-grow"><span>{tr("Adresse de base")}</span><div className="nya-code"><code>{`${origin}/v1`}</code><CopyButton text={`${origin}/v1`} /></div></label>
      {models.length > 0 && <label className="nya-field"><span>{tr("Modèle")}</span><select value={model} onChange={(event) => setModel(event.target.value)}>{models.map((id) => <option key={id} value={id}>{id}</option>)}</select></label>}
    </div>
    <Tabs items={snippets.map((snippet) => [snippet.id, snippet.label])} active={current.id} onChange={setActive} label={tr("Outil")} />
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
      <div><strong>{tr("Mes clés")}</strong><small>{tr("Une clé ny_ par outil ou par machine. Elle donne accès aux modèles autorisés pour ton compte, rien d'autre dans Noyau.")}</small></div>
      {!form && <button type="button" className="nya-primary" onClick={() => { setCreated(null); setForm({ name: "", days: 90 }); }}>{tr("Nouvelle clé")}</button>}
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {form && <form className="nya-form" onSubmit={create}>
      <div className="nyg-row">
        <label className="nya-field nyg-grow"><span>{tr("Nom")}</span><input aria-label={tr("Nom")} value={form.name} maxLength={60} required placeholder={tr("OpenCode du portable")} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="nya-field"><span>{tr("Validité")}</span><select aria-label={tr("Validité")} value={form.days} onChange={(event) => setForm({ ...form, days: event.target.value })}>{LIFETIMES.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}</select></label>
      </div>
      <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setForm(null)}>{tr("Annuler")}</button><button type="submit" className="nya-primary" disabled={!form.name.trim()}>{tr("Créer la clé")}</button></div>
    </form>}
    {created?.key && <div className="nya-reveal" role="status">
      <p><b>{tr("Copie cette clé maintenant :")}</b> {tr("Noyau n'en garde qu'une empreinte et ne pourra plus l'afficher.")}</p>
      <div className="nya-code nya-secret"><code>{created.key}</code><CopyButton text={created.key} label="Copier la clé" /></div>
      <Snippets origin={origin} models={models} secret={created.key} />
      <div className="nya-actions"><button type="button" className="nya-ghost" onClick={() => setCreated(null)}>{tr("J'ai copié la clé")}</button></div>
    </div>}
    <div className="nya-list">
      {keys.length === 0 && <p className="nyg-empty">{tr("Aucune clé pour l'instant.")}</p>}
      {keys.map((key) => <div key={key.id} className={`nya-token${key.expired ? " expired" : ""}`}>
        <div className="nya-token-main">
          <strong>{key.name} <span className="nya-pill">{key.prefix}</span>{key.expired && <span className="nya-pill">{tr("Expirée")}</span>}</strong>
          <small>{tr("Créée le")} {day(key.createdAt)} · {key.expiresAt ? `${key.expired ? tr("Expirée le") : tr("Expire le")} ${day(key.expiresAt)}` : tr("Sans expiration")} · {key.lastUsedAt ? `${tr("Utilisée le")} ${when(key.lastUsedAt)}` : tr("Jamais utilisée")}</small>
        </div>
        <button type="button" className={`nya-danger${confirm === key.id ? " confirm" : ""}`} onClick={() => revoke(key.id)} onBlur={() => setConfirm("")}>{confirm === key.id ? tr("Confirmer la révocation") : tr("Révoquer")}</button>
      </div>)}
    </div>
  </div>;
}

// Coût équivalent API ; « ≈ » et infobulle quand il repose sur un tarif estimé.
function Cost({ value, estimated, from = [] }) {
  if (value === null || value === undefined) return "—";
  const text = value > 0 && value < 0.01 ? `< ${money(0.01)}` : money(value);
  if (!estimated) return text;
  const title = tr("Contient des estimations : tarif inconnu pour {0}", from.join(", "));
  return <span className="nyg-estimate" title={title} aria-label={`${text}, ${title}`}>≈ {text}</span>;
}

function UsageTable({ title, rows }) {
  if (!rows?.length) return null;
  return <div className="nyg-table" role="table" aria-label={title}>
    <div className="nyg-tr nyg-th" role="row"><span role="columnheader">{title}</span><span role="columnheader">{tr("Requêtes")}</span><span role="columnheader">{tr("Jetons")}</span><span role="columnheader">{tr("Erreurs")}</span><span role="columnheader">{tr("Coût")}</span></div>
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
      <label className="nya-field"><span>{tr("Période")}</span><select aria-label={tr("Période")} value={days} onChange={(event) => setDays(Number(event.target.value))}>{[[1, "Aujourd'hui"], [7, "7 jours"], [30, "30 jours"], [90, "90 jours"]].map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}</select></label>
      {admin && <label className="nya-field"><span>{tr("Compte")}</span><select aria-label={tr("Compte")} value={scope} onChange={(event) => setScope(event.target.value)}><option value="me">{tr("Moi")}</option><option value="all">{tr("Tout le monde")}</option>{profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>}
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {totals && <div className="nyg-stats">
      {[["Requêtes", totals.requests], ["Jetons envoyés", totals.promptTokens], ["Jetons reçus", totals.completionTokens], ["Erreurs", totals.errors]].map(([label, value]) => <div key={label} className="nyg-stat"><small>{tr(label)}</small><b>{num(value)}</b></div>)}
      {totals.cost !== null && totals.cost !== undefined && <div className="nyg-stat"><small>{tr("Coût équivalent API")}</small><b><Cost value={totals.cost} estimated={totals.estimated} from={totals.estimatedFrom}/></b>{totals.estimated && <small>{tr("dont des tarifs estimés")}</small>}</div>}
    </div>}
    {totals?.requests === 0 && <p className="nyg-empty">{tr("Aucun appel sur cette période.")}</p>}
    <UsageTable title={tr("Compte")} rows={data?.byProfile} />
    <UsageTable title={tr("Modèle")} rows={data?.byModel} />
    <UsageTable title={tr("Clé")} rows={data?.byKey} />
    {data?.recent?.length > 0 && <details className="nyg-recent"><summary>{tr("Derniers appels")}</summary>
      <ul>{data.recent.map((entry) => <li key={entry.id || `${entry.at}-${entry.keyId}`} className={entry.status >= 400 || entry.error ? "error" : ""}>
        <span>{when(entry.at)}</span><span>{entry.model || "—"}</span><span>{scope === "me" ? entry.keyName : `${entry.profileName} · ${entry.keyName}`}</span>
        <span>{entry.error ? entry.error : `${num(entry.totalTokens)} ${tr("jetons")}${entry.estimated ? " ≈" : ""}`}</span><span>{(entry.durationMs / 1000).toFixed(1)} s</span>
      </li>)}</ul>
    </details>}
  </div>;
}

function ProviderForm({ api, initial, onDone, onCancel }) {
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
      onDone();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  const set = (patch) => { setForm({ ...form, ...patch }); setResult(null); };
  return <form className="nya-form" onSubmit={save} aria-label={tr("Fournisseur")}>
    <div className="nyg-row">
      <label className="nya-field nyg-grow"><span>{tr("Nom")}</span><input aria-label={tr("Nom du fournisseur")} value={form.name} required maxLength={60} placeholder="Atlas" onChange={(event) => set({ name: event.target.value })} /></label>
      <label className="nya-field"><span>{tr("Type")}</span><select aria-label={tr("Type")} value={form.kind} onChange={(event) => set({ kind: event.target.value, baseUrl: event.target.value === "ollama" && !form.baseUrl ? "http://127.0.0.1:11434" : form.baseUrl })}>{KINDS.map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}</select></label>
    </div>
    <label className="nya-field"><span>{tr("Adresse")}</span><input aria-label={tr("Adresse")} value={form.baseUrl} required inputMode="url" placeholder={form.kind === "ollama" ? "http://127.0.0.1:11434" : "http://10.0.0.5:8000/v1"} onChange={(event) => set({ baseUrl: event.target.value })} /><small>{form.kind === "ollama" ? tr("Racine d'Ollama, sans /v1.") : tr("Adresse qui sert /models et /chat/completions (vLLM, LiteLLM, LM Studio, orchestrateur…).")}</small></label>
    <label className="nya-field"><span>{tr("Clé API amont")}</span><input aria-label={tr("Clé API amont")} type="password" autoComplete="off" value={form.apiKey} placeholder={initial?.hasApiKey ? tr("Enregistrée — laisser vide pour la garder") : tr("Facultative")} onChange={(event) => set({ apiKey: event.target.value })} /><small>{tr("Chiffrée sur le serveur, jamais renvoyée au navigateur ni aux utilisateurs.")}</small></label>
    <div className="nyg-row">
      <label className="nya-field"><span>{tr("Préfixe des modèles")}</span><input aria-label={tr("Préfixe des modèles")} value={form.prefix} placeholder="atlas/" maxLength={32} onChange={(event) => set({ prefix: event.target.value })} /></label>
      <label className="nya-field"><span>{tr("Délai maximal (s)")}</span><input aria-label={tr("Délai maximal")} type="number" min={5} max={1800} value={Math.round(form.timeoutMs / 1000)} onChange={(event) => set({ timeoutMs: Number(event.target.value) * 1000 })} /></label>
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {result && <p className={result.ok ? "nyg-ok" : "nya-error"} role="status">{result.ok ? `${tr("Connexion réussie")} · ${result.models.length} ${tr("modèles")} · ${result.latencyMs} ms` : result.error}</p>}
    <div className="nya-actions"><button type="button" className="nya-ghost" onClick={onCancel}>{tr("Annuler")}</button><button type="button" className="nya-ghost" disabled={busy || !form.baseUrl} onClick={test}>{tr("Tester la connexion")}</button><button type="submit" className="nya-primary" disabled={busy || !form.name.trim()}>{tr("Enregistrer")}</button></div>
  </form>;
}

function Providers({ api, overview, reload }) {
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const run = async (work) => { try { await work(); setError(""); await reload(); } catch (failure) { setError(failure.message); } };
  const patch = (provider, body) => run(() => api(`/api/gateway/admin/providers/${encodeURIComponent(provider.id)}`, { method: "PATCH", body: JSON.stringify(body) }));
  const toggleModel = (provider, id) => patch(provider, { models: provider.models.map((model) => (model.id === id ? { ...model, enabled: !model.enabled } : model)) });
  return <div className="nyg-stack">
    <div className="nya-head">
      <div><strong>{tr("Fournisseurs amont")}</strong><small>{tr("Ollama local ou toute API compatible OpenAI. Les utilisateurs ne voient que les noms des modèles, jamais l'adresse ni la clé.")}</small></div>
      {!editing && <button type="button" className="nya-primary" onClick={() => setEditing("new")}>{tr("Ajouter un fournisseur")}</button>}
    </div>
    {error && <p className="nya-error" role="alert">{error}</p>}
    {editing === "new" && <ProviderForm api={api} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); reload(); }} />}
    {overview.providers.length === 0 && editing !== "new" && <p className="nyg-empty">{tr("Aucun fournisseur. Ajoute ton Ollama ou ton orchestrateur pour commencer.")}</p>}
    {overview.providers.map((provider) => editing === provider.id
      ? <ProviderForm key={provider.id} api={api} initial={provider} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); reload(); }} />
      : <article key={provider.id} className={`nyg-provider${provider.enabled ? "" : " off"}`} aria-label={provider.name}>
        <header>
          <div className="nya-token-main"><strong>{provider.name} <span className="nya-pill">{provider.virtual ? tr("Moteur de Noyau") : KINDS.find(([id]) => id === provider.kind)?.[1]}</span>{provider.hasApiKey && <span className="nya-pill">{tr("Clé enregistrée")}</span>}{provider.prefix && <span className="nya-pill">{provider.prefix}</span>}</strong><small>{provider.virtual ? tr("Réglé dans Administration > Moteurs.") : provider.baseUrl}</small></div>
          <label className="nyg-switch"><input type="checkbox" checked={provider.enabled} aria-label={`${tr("Activer")} ${provider.name}`} onChange={() => patch(provider, { enabled: !provider.enabled })} /><span>{provider.enabled ? tr("Actif") : tr("Coupé")}</span></label>
        </header>
        <div className="nyg-models">
          {provider.models.length === 0 && <small>{tr("Aucun modèle importé.")}</small>}
          {provider.models.map((model) => <label key={model.id} className={model.enabled ? "on" : ""}><input type="checkbox" checked={model.enabled} disabled={provider.virtual} onChange={() => toggleModel(provider, model.id)} />{provider.prefix}{model.id}</label>)}
        </div>
        <div className="nya-actions">
          <button type="button" className="nya-ghost" onClick={() => run(() => api(`/api/gateway/admin/providers/${encodeURIComponent(provider.id)}/import`, { method: "POST" }))}>{tr("Importer les modèles")}</button>
          {!provider.virtual && <button type="button" className="nya-ghost" onClick={() => setEditing(provider.id)}>{tr("Modifier")}</button>}
          {!provider.virtual && <button type="button" className={`nya-danger${confirm === provider.id ? " confirm" : ""}`} onBlur={() => setConfirm("")} onClick={() => (confirm === provider.id ? run(() => api(`/api/gateway/admin/providers/${encodeURIComponent(provider.id)}`, { method: "DELETE" })) : setConfirm(provider.id))}>{confirm === provider.id ? tr("Confirmer la suppression") : tr("Supprimer")}</button>}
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
  const empty = inherit ? tr("Hérité du rôle") : null;
  return <div className="nyg-rule">
    <label className="nya-field nyg-grow"><span>{tr("Modèles autorisés")}</span><input list="nyg-models" value={field("models")} placeholder={empty || tr("Tous les modèles")} onChange={(event) => set("models", event.target.value)} /><datalist id="nyg-models">{models.map((id) => <option key={id} value={id} />)}</datalist></label>
    <label className="nya-field"><span>{tr("Requêtes / minute")}</span><input type="number" min={0} value={field("rpm")} placeholder={empty || tr("Illimité")} onChange={(event) => set("rpm", event.target.value)} /></label>
    <label className="nya-field"><span>{tr("Jetons / jour")}</span><input type="number" min={0} step={1000} value={field("tokensPerDay")} placeholder={empty || tr("Illimité")} onChange={(event) => set("tokensPerDay", event.target.value)} /></label>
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
        <div className="nya-token-main"><strong>{tr("Passerelle de modèles")}</strong><small>{tr("Coupée, /v1 répond 503 à toutes les clés sans les supprimer.")}</small></div>
        <label className="nyg-switch"><input type="checkbox" aria-label={tr("Activer la passerelle")} checked={draft.enabled} onChange={() => save({ ...draft, enabled: !draft.enabled })} /><span>{draft.enabled ? tr("Active") : tr("Coupée")}</span></label>
      </header>
      <label className="nya-field nya-narrow"><span>{tr("Taille maximale d'une requête (Mo)")}</span><input type="number" min={1} max={64} value={draft.maxBodyMb} onChange={(event) => setDraft({ ...draft, maxBodyMb: Number(event.target.value) })} /></label>
    </article>
    {[["admin", "Administrateurs"], ["user", "Utilisateurs"]].map(([role, label]) => <article key={role} className="nyg-provider" aria-label={tr(label)}>
      <strong>{tr(label)}</strong>
      <RuleFields rule={draft.roles[role]} models={models} onChange={(rule) => setDraft({ ...draft, roles: { ...draft.roles, [role]: rule } })} />
    </article>)}
    <article className="nyg-provider">
      <div className="nya-token-main"><strong>{tr("Exceptions par compte")}</strong><small>{tr("Un champ vide reprend la règle du rôle. Le joker * marche en fin de nom : atlas/*.")}</small></div>
      {Object.entries(draft.profiles).map(([id, rule]) => <div key={id} className="nyg-override">
        <div className="nyg-row"><b className="nyg-grow">{nameOf(id)}</b><button type="button" className="nya-danger" onClick={() => { const profiles = { ...draft.profiles }; delete profiles[id]; setDraft({ ...draft, profiles }); }}>{tr("Retirer")}</button></div>
        <RuleFields inherit rule={rule} models={models} onChange={(next) => setDraft({ ...draft, profiles: { ...draft.profiles, [id]: next } })} />
      </div>)}
      {people.length > 0 && <div className="nyg-row">
        <select aria-label={tr("Compte à régler")} value={picked} onChange={(event) => setPicked(event.target.value)}><option value="">{tr("Choisir un compte…")}</option>{people.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select>
        <button type="button" className="nya-ghost" disabled={!picked} onClick={() => { setDraft({ ...draft, profiles: { ...draft.profiles, [picked]: {} } }); setPicked(""); }}>{tr("Ajouter une exception")}</button>
      </div>}
    </article>
    {overview.keys.length > 0 && <article className="nyg-provider" aria-label={tr("Clés de tous les comptes")}>
      <strong>{tr("Clés de tous les comptes")}</strong>
      <div className="nya-list">{overview.keys.map((key) => <div key={key.id} className={`nya-token${key.expired ? " expired" : ""}`}>
        <div className="nya-token-main"><strong>{key.name} <span className="nya-pill">{key.prefix}</span></strong><small>{key.profileName} · {key.lastUsedAt ? `${tr("Utilisée le")} ${when(key.lastUsedAt)}` : tr("Jamais utilisée")}</small></div>
        <button type="button" className={`nya-danger${confirmKey === key.id ? " confirm" : ""}`} onBlur={() => setConfirmKey("")} onClick={() => (confirmKey === key.id ? revokeKey(key.id) : setConfirmKey(key.id))}>{confirmKey === key.id ? tr("Confirmer la révocation") : tr("Révoquer")}</button>
      </div>)}</div>
    </article>}
    {error && <p className="nya-error" role="alert">{error}</p>}
    <div className="nya-actions">{saved && <span className="nyg-ok" role="status">{tr("Enregistré")}</span>}<button type="button" className="nya-primary" onClick={() => save()}>{tr("Enregistrer les règles")}</button></div>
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
  const tabs = [["keys", tr("Mes clés")], ["usage", tr("Usage")], ["help", tr("Brancher un outil")], ...(isAdmin ? [["providers", tr("Fournisseurs")], ["rules", tr("Règles et limites")]] : [])];
  const rule = status?.rule;
  return <div className="panel nya nyg">
    {status && !status.enabled && <p className="nyg-banner" role="note">{isAdmin ? tr("La passerelle est coupée : ajoute un fournisseur, puis active-la dans Règles et limites.") : tr("La passerelle est coupée par l'administrateur. Tes clés restent valables pour sa réouverture.")}</p>}
    {status && <div className="nyg-summary">
      <span><small>{tr("Modèles ouverts")}</small><b>{status.models.length}</b></span>
      <span><small>{tr("Jetons aujourd'hui")}</small><b>{num(status.tokensToday)}{rule?.tokensPerDay ? ` / ${num(rule.tokensPerDay)}` : ""}</b></span>
      <span><small>{tr("Limite")}</small><b>{limitText(rule?.rpm, "req./min")}</b></span>
    </div>}
    {error && <p className="nya-error" role="alert">{error}</p>}
    <Tabs items={tabs} active={tab} onChange={setTab} label={tr("Passerelle")} />
    {tab === "keys" && <Keys api={api} status={status} origin={origin} />}
    {tab === "usage" && <Usage api={api} admin={isAdmin} profiles={overview?.profiles || []} />}
    {tab === "help" && <div className="nyg-stack">
      <div className="nya-head"><div><strong>{tr("Brancher un outil")}</strong><small>{tr("La passerelle parle le format OpenAI (/v1/models, /v1/chat/completions, /v1/completions, /v1/embeddings) et Anthropic (/v1/messages). Mets ta clé dans NOYAU_API_KEY plutôt que dans un fichier.")}</small></div></div>
      <Snippets origin={origin} models={(status?.models || []).map((model) => model.id)} />
      {status?.models?.length > 0 && <ul className="nyg-model-list" aria-label={tr("Modèles ouverts")}>{status.models.map((model) => <li key={model.id}><code>{model.id}</code><small>{model.provider}</small></li>)}</ul>}
    </div>}
    {tab === "providers" && overview && <Providers api={api} overview={overview} reload={reload} />}
    {tab === "rules" && overview && <Rules api={api} overview={overview} reload={reload} />}
  </div>;
}
