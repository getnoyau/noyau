// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { tr, trCount } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";
import { setModules } from "./app-modules.js";
import { refreshPluginContributions } from "./plugin-views.jsx";

// Gestionnaire de plugins (Administration) : activer, proposer aux membres, désinstaller, réinstaller après lecture des permissions.
const RISK_LABEL = { low: "Faible", medium: "Modéré", high: "Élevé", critical: "Critique" };
const availabilityOptions = () => [{ value: "admins", label: tr("Administrateurs") }, { value: "members", label: tr("Tous les membres") }];

function PluginIcon({ svg }) {
  // Masque CSS : l'icône prend la couleur du texte sans insérer de balisage venu du plugin.
  const style = svg ? { WebkitMaskImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`, maskImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")` } : undefined;
  return <span className="nyadm-avatar nyplug-icon" aria-hidden="true"><i style={style} className={svg ? "" : "empty"} /></span>;
}

function Permissions({ permissions }) {
  if (!permissions.length) return <small>{tr("Aucune permission particulière : le plugin ne voit que ses propres données.")}</small>;
  return <ul className="nyplug-perms">{permissions.map((permission) => <li key={permission.id}><span>{tr(permission.label)}{permission.added && <em className="nyplug-new"> · {tr("nouvelle")}</em>}</span><b className={`nyplug-risk ${permission.risk}`}>{tr(RISK_LABEL[permission.risk])}</b></li>)}</ul>;
}


const sourceLabel = (source) => !source || source.kind === "bundled" ? "" : source.kind === "registry" ? tr("Catalogue Noyau") : source.kind === "git" ? source.url : source.kind === "folder" ? source.path : source.name;

function VerifiedNotice() {
  return <p className="nyplug-verified" role="note"><strong>{tr("Catalogue Noyau")}</strong> {tr("Cette version a été relue avant d'entrer au catalogue, et sa signature est vérifiée. Elle tourne isolée, avec les seules permissions ci-dessous.")}</p>;
}

function UnverifiedNotice() {
  return <p className="nyplug-unverified" role="note"><strong>{tr("Non vérifié")}</strong> {tr("Personne n'a relu ce plugin. Il tourne isolé, sans accès au disque ni au réseau hors de ses permissions, mais n'installez que ce dont vous connaissez l'auteur.")}</p>;
}

function Requests({ plugin, url, run, api }) {
  return <article><div><strong>{tr("Demandes des membres")}</strong>
    <ul className="nyplug-requests">{plugin.requests.map((request) => <li key={request.profileId}><span><b>{request.name || request.profileId}</b>{request.message ? ` · ${request.message}` : ""}</span>
      <button type="button" className="nyadm-ghost" onClick={() => run(() => api(`${url}/requests/${encodeURIComponent(request.profileId)}`, { method: "DELETE" }))}>{tr("Ignorer")}</button></li>)}</ul>
    <small>{tr("Pour accepter, passez « Disponible pour » à Tous les membres.")}</small></div></article>;
}

function Settings({ plugin, url, api, onSaved }) {
  const [values, setValues] = useState({});
  const [state, setState] = useState("");
  const save = async (event) => {
    event.preventDefault();
    setState("saving");
    try { await api(`${url}/settings`, { method: "PUT", body: JSON.stringify({ values }) }); setValues({}); setState("saved"); await onSaved(); }
    catch (failure) { setState(failure.message); }
  };
  const field = (setting) => {
    const id = `nyplug-${plugin.id}-${setting.key}`;
    const value = setting.key in values ? values[setting.key] : setting.value;
    const set = (next) => setValues((current) => ({ ...current, [setting.key]: next }));
    if (setting.type === "boolean") return <label key={setting.key} className="checkbox-option"><input type="checkbox" checked={Boolean(value)} onChange={(event) => set(event.target.checked)} />{setting.label}</label>;
    if (setting.type === "select") return <label key={setting.key} className="nyplug-field"><span>{setting.label}</span><MenuSelect className="setting-select" value={String(value ?? "")} onChange={set} label={setting.label} options={setting.options.map((option) => ({ value: option, label: option }))} /></label>;
    if (setting.type === "secret") return <label key={setting.key} className="nyplug-field" htmlFor={id}><span>{setting.label}</span><input id={id} type="password" autoComplete="off" placeholder={setting.set ? tr("Enregistré · laisser vide pour garder") : ""} value={values[setting.key] || ""} onChange={(event) => set(event.target.value)} /></label>;
    return <label key={setting.key} className="nyplug-field" htmlFor={id}><span>{setting.label}</span><input id={id} type={setting.type === "number" ? "number" : "text"} value={value ?? ""} onChange={(event) => set(setting.type === "number" ? event.target.value : event.target.value)} /></label>;
  };
  return <article className="nyplug-settings"><form onSubmit={save}><strong>{tr("Réglages")}</strong>
    {plugin.settings.map(field)}
    <span className="nyadm-row-actions"><small role="status">{state === "saved" ? tr("Enregistré.") : state === "saving" ? tr("Enregistrement…") : state}</small>
      <button type="submit" className="nyadm-primary" disabled={!Object.keys(values).length || state === "saving"}>{tr("Enregistrer")}</button></span>
  </form></article>;
}

function Runtime({ runtime }) {
  const state = runtime.disabledReason === "crashes" ? tr("Coupé après 5 plantages") : runtime.running ? tr("En marche") : tr("À l'arrêt (démarre au premier appel)");
  return <article><div><strong>{tr("Processus isolé")}</strong><small>{state}{runtime.crashes ? ` · ${trCount(runtime.crashes, "{0} plantage récent", "{0} plantages récents")}` : ""}</small>
    {runtime.logs?.length > 0 && <details className="nyplug-logs"><summary>{tr("Journal ({0} lignes)", runtime.logs.length)}</summary><pre>{runtime.logs.join("\n")}</pre></details>}</div></article>;
}

const readBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

// Installer un plugin tiers : source, aperçu (rien n'est lancé), puis acceptation explicite des permissions.
function InstallPanel({ api, onInstalled }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("registry");
  const [catalog, setCatalog] = useState(null);
  const [value, setValue] = useState("");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reset = () => { setPreview(null); setAccepted(false); setError(""); };
  useEffect(() => {
    if (!open || kind !== "registry" || catalog) return;
    api("/api/plugins/registry").then((reply) => setCatalog({ plugins: reply.plugins || [] }), (failure) => setCatalog({ plugins: [], error: failure.message }));
  }, [open, kind, catalog, api]);
  const analyse = async (event) => {
    event.preventDefault();
    setBusy(true); reset();
    try {
      const body = kind === "archive" ? { kind, name: file?.name, data: file ? await readBase64(file) : "" } : kind === "registry" ? { kind, id: value } : kind === "git" ? { kind, url: value.trim() } : { kind, path: value.trim() };
      setPreview((await api("/api/plugins/install/preview", { method: "POST", body: JSON.stringify(body) })).preview);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const cancel = async () => { if (preview) await api(`/api/plugins/install/${encodeURIComponent(preview.token)}`, { method: "DELETE" }).catch(() => {}); reset(); };
  const confirm = async () => {
    setBusy(true); setError("");
    try {
      await api("/api/plugins/install/confirm", { method: "POST", body: JSON.stringify({ token: preview.token, acceptedPermissions: preview.permissions.map((permission) => permission.id) }) });
      reset(); setValue(""); setFile(null); setOpen(false); await onInstalled();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  if (!open) return <button type="button" className="nyadm-primary" onClick={() => setOpen(true)}>{tr("Installer un plugin")}</button>;
  const sources = [{ value: "registry", label: tr("Catalogue Noyau") }, { value: "git", label: tr("Dépôt Git (https)") }, { value: "archive", label: tr("Archive .tgz") }, { value: "folder", label: tr("Dossier sur le serveur") }];
  return <div className="nyplug-install" data-testid="plugin-install">
    {!preview ? <form onSubmit={analyse}>
      <MenuSelect className="setting-select" value={kind} onChange={(next) => { setKind(next); setValue(""); setFile(null); }} label={tr("Source du plugin")} options={sources} />
      {kind === "registry"
        ? !catalog ? <small className="nyplug-catalog-note">{tr("Chargement du catalogue…")}</small>
          : catalog.plugins.length ? <MenuSelect className="setting-select" value={value} onChange={setValue} label={tr("Plugin du catalogue")} options={[{ value: "", label: tr("Choisir un plugin") }, ...catalog.plugins.map((plugin) => ({ value: plugin.id, label: `${plugin.name} · ${plugin.version}${plugin.installed ? ` · ${tr("installé")}` : ""}` }))]} />
          : <small className="nyplug-catalog-note">{catalog.error || tr("Le catalogue est encore vide.")}</small>
        : kind === "archive"
        ? <input type="file" accept=".tgz,.tar.gz,application/gzip" aria-label={tr("Archive du plugin")} onChange={(event) => setFile(event.target.files?.[0] || null)} />
        : <input type="text" value={value} onChange={(event) => setValue(event.target.value)} aria-label={kind === "git" ? tr("Adresse du dépôt") : tr("Chemin du dossier")} placeholder={kind === "git" ? "https://github.com/atlas/noyau-plugin-orbit" : "/srv/plugins/orbit"} />}
      <span className="nyadm-row-actions">
        <button type="button" className="nyadm-ghost" onClick={() => { reset(); setOpen(false); }}>{tr("Annuler")}</button>
        <button type="submit" className="nyadm-primary" disabled={busy || (kind === "archive" ? !file : !value.trim())}>{busy ? tr("Analyse…") : tr("Analyser")}</button>
      </span>
    </form> : <div className="nyplug-preview">
      <strong>{preview.name} <span className="nyadm-you">{preview.version}</span>{preview.replaces && <small> · {tr("remplace la version {0}", preview.replaces)}</small>}</strong>
      <small>{preview.description}</small>
      <small>{[preview.author?.name, preview.license, tr("Noyau {0}", preview.noyau)].filter(Boolean).join(" · ")}</small>
      {preview.verified ? <VerifiedNotice /> : <UnverifiedNotice />}
      {!preview.compatible && <p className="nyadm-error" role="alert">{tr("Demande Noyau {0}.", preview.noyau)}</p>}
      {preview.warnings?.map((warning) => <small key={warning} className="nyplug-warning">{warning}</small>)}
      <strong>{tr("Permissions demandées")}</strong>
      <Permissions permissions={preview.permissions} />
      <label className="checkbox-option nyplug-accept"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />{preview.permissions.length ? tr("J'ai lu l'avertissement et j'accorde ces permissions") : tr("J'ai lu l'avertissement")}</label>
      <span className="nyadm-row-actions">
        <button type="button" className="nyadm-ghost" disabled={busy} onClick={cancel}>{tr("Annuler")}</button>
        <button type="button" className="nyadm-primary" disabled={busy || !accepted || !preview.compatible} onClick={confirm}>{tr("Installer")}</button>
      </span>
    </div>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
  </div>;
}

function PluginRow({ plugin, api, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [purge, setPurge] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const run = async (work) => {
    setBusy(true); setError("");
    try { await work(); await onChanged(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const url = `/api/plugins/${encodeURIComponent(plugin.id)}`;
  const patch = (changes) => run(() => api(url, { method: "PATCH", body: JSON.stringify(changes) }));
  const remove = () => { if (!confirmRemove) { setConfirmRemove(true); return; } run(() => api(`${url}${purge ? "?purge=1" : ""}`, { method: "DELETE" })); };
  const community = plugin.kind !== "bundled";
  const install = () => run(async () => { await api(`${url}/install`, { method: "POST", body: JSON.stringify({ acceptedPermissions: plugin.permissions.map((permission) => permission.id) }) }); setAccepting(false); setAccepted(false); });
  const state = !plugin.installed ? tr("Désinstallé") : !plugin.compatible ? tr("Incompatible") : plugin.enabled ? tr("Activé") : tr("Désactivé");
  return <details className={`nyadm-user nyplug${plugin.installed && plugin.enabled ? "" : " disabled"}`} data-plugin={plugin.id}>
    <summary>
      <PluginIcon svg={plugin.icon} />
      <span className="nyadm-user-main">
        <strong>{tr(plugin.name)}<span className="nyadm-you">{plugin.version}</span></strong>
        <small>{tr(plugin.description)}</small>
      </span>
      <span className="nyadm-chips">
        <span className="nyadm-chip">{plugin.kind === "bundled" ? tr("Intégré") : plugin.verified ? tr("Vérifié") : tr("Non vérifié")}</span>
        <span className={`nyadm-chip${plugin.installed && plugin.enabled ? " accent" : ""}`}>{state}</span>
      </span>
      <span className="nyadm-chevron" aria-hidden="true" />
    </summary>
    <div className="nyadm-user-body">
      {plugin.installed ? <>
        <article><div><strong>{tr("Activé")}</strong><small>{!plugin.compatible ? tr("Demande Noyau {0}.", plugin.noyau) : plugin.enabled ? tr("Visible dans la navigation, ses routes et ses outils répondent.") : tr("Masqué partout ; ses données restent sur le disque.")}</small></div>
          <button type="button" role="switch" aria-checked={plugin.enabled} aria-label={tr("Activer {0}", tr(plugin.name))} disabled={busy || (!plugin.enabled && !plugin.compatible)} className={`ny-switch${plugin.enabled ? " on" : ""}`} onClick={() => patch({ enabled: !plugin.enabled })}><span aria-hidden="true" /></button>
        </article>
        <article><div><strong>{tr("Disponible pour")}</strong><small>{plugin.availability === "members" ? tr("Chaque membre l'utilise avec ses propres données.") : tr("Seuls les administrateurs le voient.")}</small></div>
          <MenuSelect className="setting-select" value={plugin.availability} onChange={(availability) => patch({ availability })} label={tr("Disponibilité de {0}", tr(plugin.name))} options={availabilityOptions()} />
        </article>
        <article><div><strong>{tr("Permissions accordées")}</strong><Permissions permissions={plugin.permissions} /></div></article>
        {plugin.ai && <article><div><strong>{tr("IA de Noyau")}</strong><small>{plugin.ai.enabled ? tr("Le plugin peut envoyer du texte au modèle, au nom du compte qui l'utilise.") : tr("Coupée : le plugin reste installé, ses appels à l'IA sont refusés.")}</small></div>
          <button type="button" role="switch" aria-checked={plugin.ai.enabled} aria-label={tr("IA pour {0}", tr(plugin.name))} disabled={busy} className={`ny-switch${plugin.ai.enabled ? " on" : ""}`} onClick={() => patch({ ai: !plugin.ai.enabled })}><span aria-hidden="true" /></button>
        </article>}
        {plugin.requests?.length > 0 && <Requests plugin={plugin} url={url} run={run} api={api} />}
        {community && plugin.settings?.length > 0 && <Settings plugin={plugin} url={url} api={api} onSaved={onChanged} />}
        {community && plugin.runtime && <Runtime runtime={plugin.runtime} />}
        <article><div><strong>{tr("Désinstaller")}</strong><small>{plugin.kind === "bundled" ? tr("Retire le plugin de l'interface. Ses données restent sur le disque et reviennent si vous le réinstallez.") : tr("Retire le plugin et ses fichiers.")}</small>
          {community && <label className="checkbox-option nyplug-accept"><input type="checkbox" checked={purge} onChange={(event) => setPurge(event.target.checked)} />{tr("Supprimer aussi ses données (gardées 30 jours dans la corbeille)")}</label>}</div>
          <button type="button" className={`nyadm-danger${confirmRemove ? " confirm" : ""}`} disabled={busy} onClick={remove} onBlur={() => setConfirmRemove(false)}>{confirmRemove ? tr("Confirmer la désinstallation") : tr("Désinstaller")}</button>
        </article>
      </> : <>
        <article><div><strong>{tr("Permissions demandées")}</strong><Permissions permissions={plugin.permissions} />
          {accepting && plugin.permissions.length > 0 && <label className="checkbox-option nyplug-accept"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />{tr("J'accorde ces permissions")}</label>}
        </div>
          {accepting ? <span className="nyadm-row-actions">
            <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => { setAccepting(false); setAccepted(false); }}>{tr("Annuler")}</button>
            <button type="button" className="nyadm-primary" disabled={busy || !plugin.compatible || (plugin.permissions.length > 0 && !accepted)} onClick={install}>{tr("Installer")}</button>
          </span> : <button type="button" className="nyadm-primary" disabled={busy || !plugin.compatible} onClick={() => setAccepting(true)}>{tr("Réinstaller")}</button>}
        </article>
      </>}
      <article><div><strong>{tr("Auteur et licence")}</strong><small>{[plugin.author?.name, plugin.license, tr("Noyau {0}", plugin.noyau), sourceLabel(plugin.source)].filter(Boolean).join(" · ")}</small></div></article>
      {error && <p className="nyadm-error" role="alert">{error}</p>}
    </div>
  </details>;
}

export default function PluginManager({ api }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await api("/api/plugins")); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  // Après chaque changement, la navigation reprend tout de suite l'état des plugins.
  const changed = useCallback(async () => {
    await load();
    try { setModules((await api("/api/config")).modules); } catch {}
    refreshPluginContributions();
  }, [api, load]);
  const plugins = data?.plugins || [];
  const active = plugins.filter((plugin) => plugin.installed && plugin.enabled).length;
  return <section className="panel nyadm-card" id="plugins" data-testid="plugin-manager">
    <header className="nyadm-head"><div><strong>{tr("Plugins")}</strong>{data ? <p>{tr("{0} actifs sur {1}. Un plugin ne voit que ses données et les permissions accordées ; chaque membre l'utilise avec ses propres données.", active, plugins.length)}</p> : <AdminSkeleton kind="line" />}</div>
      <InstallPanel api={api} onInstalled={changed} /></header>
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    {(data?.problems || []).map((problem) => <p key={problem.dir} className="nyadm-error" role="alert">{tr("Plugin ignoré ({0}) : {1}", problem.dir, problem.error)}</p>)}
    {!data && !error && <AdminSkeleton kind="list" count={3} />}
    <div className="nyadm-list">{plugins.map((plugin) => <PluginRow key={plugin.id} plugin={plugin} api={api} onChanged={changed} />)}</div>
  </section>;
}
