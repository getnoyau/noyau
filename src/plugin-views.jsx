// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import "./plugin-views.css";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

// Vues des plugins tiers : blocs déclaratifs rendus par Noyau, ou page isolée en iframe (sans cookies ni réseau).
// Identifiant de vue côté client : « plugin:<id>/<vue> ».
let request = null;
let state = { plugins: [] };
const listeners = new Set();
const emit = () => { for (const listener of listeners) listener(); };

let offlineStore = null;
export function configurePluginViews(api, offline = null) {
  request = api;
  offlineStore = offline;
}

// Pont « noyau:offline » des pages en iframe : uniquement les collections que le plugin a déclarées.
async function offlineBridge(pluginId, data) {
  if (!offlineStore) throw new Error(tr("Stockage hors ligne indisponible."));
  const op = String(data.op || "");
  if (op === "status") { const status = offlineStore.status(); return { state: status.state, online: status.online, pending: status.pending, conflicts: status.conflicts }; }
  const name = String(data.collection || "");
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name)) throw new Error(tr("Collection invalide."));
  const collection = offlineStore.pluginCollection(pluginId, name);
  const id = data.recordId === undefined ? undefined : String(data.recordId).slice(0, 120);
  if (op === "list") return collection.list();
  if (op === "get") return collection.get(id);
  if (op === "put") { if (!id) throw new Error(tr("Identifiant manquant.")); return collection.put(id, data.data ?? null); }
  if (op === "delete") { if (!id) throw new Error(tr("Identifiant manquant.")); return collection.remove(id); }
  if (op === "pull") return collection.pull();
  throw new Error(tr("Opération hors ligne inconnue."));
}

export async function refreshPluginContributions() {
  if (!request) return;
  try { state = { plugins: (await request("/api/plugins/contributions")).plugins || [] }; } catch { state = { plugins: [] }; }
  emit();
}

export function resetPluginContributions() { state = { plugins: [] }; emit(); }

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const usePluginContributions = () => useSyncExternalStore(subscribe, () => state, () => state);

export const pluginViewId = (pluginId, viewId) => `plugin:${pluginId}/${viewId}`;
export const isPluginView = (view) => typeof view === "string" && /^plugin:[a-z0-9-]+\/[a-z0-9-]+$/.test(view);

// Entrées de navigation des plugins tiers ; les plugins intégrés ont déjà leurs entrées historiques.
export function usePluginNav(place) {
  const { plugins } = usePluginContributions();
  const out = [];
  for (const plugin of plugins) {
    if (plugin.kind === "bundled") continue;
    for (const view of plugin.views || []) {
      if (view.kind === "builtin" || (place && view.nav !== place && !(place === "more" && view.nav === "sidebar"))) continue;
      out.push({ id: pluginViewId(plugin.id, view.id), title: view.title, plugin });
    }
  }
  return out;
}

export function PluginGlyph({ plugin, size = 16 }) {
  if (!plugin?.icon) return <AppIcon name="grid" size={size} />;
  const image = `url("data:image/svg+xml;utf8,${encodeURIComponent(plugin.icon)}")`;
  return <i className="nyplug-glyph" style={{ width: size, height: size, WebkitMaskImage: image, maskImage: image }} aria-hidden="true" />;
}

function Field({ field, value, onChange }) {
  const id = `nyplug-field-${field.key}`;
  if (field.type === "boolean") return <label className="checkbox-option"><input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />{field.label}</label>;
  return <label className="nyplug-field" htmlFor={id}><span>{field.label}</span>
    {field.type === "textarea"
      ? <textarea id={id} value={value ?? ""} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} rows={4} />
      : <input id={id} type={field.type === "number" ? "number" : "text"} value={value ?? ""} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} />}
  </label>;
}

function BlockForm({ block, act, busy }) {
  const initial = () => Object.fromEntries(block.fields.map((field) => [field.key, field.value]));
  const [values, setValues] = useState(initial);
  const submit = async (event) => {
    event.preventDefault();
    if (await act(block.action, values)) setValues(initial());
  };
  return <form className="nyplug-form" onSubmit={submit}>
    {block.fields.map((field) => <Field key={field.key} field={field} value={values[field.key]} onChange={(next) => setValues((current) => ({ ...current, [field.key]: next }))} />)}
    <button type="submit" className="nyadm-primary" disabled={busy}>{block.submit}</button>
  </form>;
}

function Block({ block, act, busy }) {
  switch (block.type) {
    case "heading": { const Tag = `h${Math.min(block.level + 1, 4)}`; return <Tag className="nyplug-heading">{block.text}</Tag>; }
    case "text": return <p className={`nyplug-text tone-${block.tone}`}>{block.text}</p>;
    case "notice": return <p className={`nyplug-notice tone-${block.tone}`} role="note">{block.text}</p>;
    case "stat": return <div className="nyplug-stat"><small>{block.label}</small><strong>{block.value}</strong>{block.hint && <small>{block.hint}</small>}</div>;
    case "divider": return <hr className="nyplug-divider" />;
    case "link": return <a className="nyplug-link" href={block.href} target="_blank" rel="noopener noreferrer">{block.label}</a>;
    case "list": return <ul className="nyplug-list">{block.items.map((item, index) => <li key={index}><span><b>{item.title}</b>{item.subtitle && <small>{item.subtitle}</small>}</span>{item.meta && <em>{item.meta}</em>}</li>)}</ul>;
    case "button": return <button type="button" className={block.style === "primary" ? "nyadm-primary" : "nyadm-ghost"} disabled={busy} onClick={() => act(block.action, block.payload)}>{block.label}</button>;
    case "form": return <BlockForm block={block} act={act} busy={busy} />;
    case "row": return <div className="nyplug-row">{block.children.map((child, index) => <Block key={index} block={child} act={act} busy={busy} />)}</div>;
    default: return null;
  }
}

// Rendu de blocs : chaque bouton ou formulaire appelle une action du plugin, puis la vue se recharge.
export function PluginBlocks({ pluginId, source, api, compact = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    const synced = (event) => { if ((event.detail?.collections || []).includes("plugins")) { setQueued(false); void loadRef.current?.(); } };
    window.addEventListener("noyau:offline-synced", synced);
    return () => window.removeEventListener("noyau:offline-synced", synced);
  }, []);
  const loadRef = useRef(null);
  const load = useCallback(async () => {
    try { setData(await api(source)); setError(""); } catch (failure) { setError(failure.message); }
  }, [api, source]);
  loadRef.current = load;
  useEffect(() => { setData(null); void load(); }, [load]);
  const act = useCallback(async (action, payload) => {
    setBusy(true); setError("");
    try {
      const response = await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ payload: payload ?? null }) });
      // Hors ligne, l'action part au retour du réseau : on le dit au lieu de relire une vue qui ne bougera pas.
      if (response?.offlineQueued) { setQueued(true); return true; }
      await load();
      return true;
    } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  }, [api, pluginId, load]);
  return <div className={`nyplug-blocks${compact ? " compact" : ""}`} data-plugin-blocks={pluginId}>
    {!data && !error && <p className="nyplug-text tone-muted">{tr("Chargement…")}</p>}
    {data?.blocks.map((block, index) => <Block key={index} block={block} act={act} busy={busy} />)}
    {queued && <p className="nyplug-notice tone-muted" role="status">{tr("Enregistré sur cet appareil, envoyé au retour du réseau.")}</p>}
    {error && <p className="nyplug-notice tone-danger" role="alert">{error}</p>}
  </div>;
}

// Page du plugin en iframe : sandbox sans même origine, pont postMessage vers les actions du plugin uniquement.
function PluginFrame({ pluginId, viewId, title, api }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const frame = useRef(null);
  useEffect(() => {
    let alive = true;
    setUrl(""); setError("");
    api(`/api/plugins/${encodeURIComponent(pluginId)}/frame/${encodeURIComponent(viewId)}`).then((reply) => { if (alive) setUrl(reply.url); }, (failure) => { if (alive) setError(failure.message); });
    return () => { alive = false; };
  }, [api, pluginId, viewId]);
  useEffect(() => {
    const onMessage = async (event) => {
      const data = event.data;
      if (!frame.current || event.source !== frame.current.contentWindow || (data?.type !== "noyau:action" && data?.type !== "noyau:offline")) return;
      const reply = { type: "noyau:result", id: data.id };
      try {
        if (data.type === "noyau:offline") reply.result = await offlineBridge(pluginId, data);
        else {
          const action = String(data.action || "");
          if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(action)) throw new Error(tr("Action invalide."));
          const response = await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(action)}`, { method: "POST", body: JSON.stringify({ payload: data.payload ?? null }) });
          reply.result = response.result;
          // Action déclarée hors ligne et mise en file : la page le sait et peut l'afficher.
          if (response.offlineQueued) reply.queued = true;
        }
      } catch (failure) { reply.error = failure.message; }
      // Origine opaque (sandbox sans allow-same-origin) : « * », mais seulement vers cette iframe.
      event.source.postMessage(reply, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [api, pluginId]);
  if (error) return <p className="nyplug-notice tone-danger" role="alert">{error}</p>;
  if (!url) return <p className="nyplug-text tone-muted">{tr("Chargement…")}</p>;
  return <iframe ref={frame} className="nyplug-frame" src={url} title={title} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" />;
}

export function PluginView({ view, api }) {
  const { plugins } = usePluginContributions();
  const [, pluginId, viewId] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(view) || [];
  const plugin = plugins.find((item) => item.id === pluginId);
  const entry = plugin?.views?.find((item) => item.id === viewId);
  if (!plugin || !entry) return <section className="nyplug-page"><p className="nyplug-notice">{tr("Ce plugin n'est pas disponible pour votre compte.")}</p></section>;
  return <section className="nyplug-page" data-plugin-view={view}>
    {!plugin.verified && <p className="nyplug-badge">{tr("Plugin non vérifié · {0}", plugin.name)}</p>}
    {entry.kind === "frame"
      ? <PluginFrame pluginId={pluginId} viewId={viewId} title={entry.title} api={api} />
      : <PluginBlocks pluginId={pluginId} source={`/api/plugins/${encodeURIComponent(pluginId)}/views/${encodeURIComponent(viewId)}`} api={api} />}
  </section>;
}

export function pluginViewTitle(view, plugins) {
  const [, pluginId, viewId] = /^plugin:([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(view) || [];
  const plugin = plugins.find((item) => item.id === pluginId);
  return { title: plugin?.views?.find((item) => item.id === viewId)?.title || tr("Plugin"), subtitle: plugin?.name || "" };
}

// Réglages > Plugins, pour un membre : ce qui est installé sur l'instance, avec « Demander » quand ce n'est pas ouvert.
export function PluginCatalog({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => { try { setData(await api("/api/plugins/catalog")); } catch (failure) { setError(failure.message); } }, [api]);
  useEffect(() => { void load(); }, [load]);
  const ask = async (id) => {
    setBusy(id); setError("");
    try { await api(`/api/plugins/${encodeURIComponent(id)}/request`, { method: "POST", body: JSON.stringify({}) }); await load(); }
    catch (failure) { setError(failure.message); } finally { setBusy(""); }
  };
  const plugins = data?.plugins || [];
  return <section className="panel nyadm-card" data-testid="plugin-catalog">
    <header className="nyadm-head"><div><strong>{tr("Plugins")}</strong><p>{tr("Installés par un administrateur. Chaque plugin ne voit que vos propres données.")}</p></div></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {data && !plugins.length && <p className="nyplug-text tone-muted">{tr("Aucun plugin installé sur cette instance.")}</p>}
    <ul className="nyplug-catalog">{plugins.map((plugin) => <li key={plugin.id} data-plugin={plugin.id}>
      <span className="nyplug-catalog-icon"><PluginGlyph plugin={plugin} size={18} /></span>
      <span className="nyplug-catalog-main"><b>{plugin.name}</b><small>{plugin.description}</small></span>
      {plugin.available ? <span className="nyadm-chip accent">{tr("Disponible")}</span>
        : plugin.requested ? <span className="nyadm-chip">{tr("Demandé")}</span>
        : <button type="button" className="nyadm-ghost" disabled={busy === plugin.id} onClick={() => ask(plugin.id)} aria-label={tr("Demander {0}", plugin.name)}>{tr("Demander")}</button>}
    </li>)}</ul>
  </section>;
}
