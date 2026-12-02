// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Markdown } from "../lazy-markdown.jsx";
import { LOCALE, tr, trCount, trKey } from "../i18n.js";
import { openAdminSection } from "../shell/settings-sections.jsx";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Copy } from "../exposure-panel.jsx";
import { AdminSkeleton } from "./admin-skeleton.jsx";
import { friendlyError } from "./friendly-error.js";
import { agentSummary } from "./admin-summary.js";
import { setUpdateAvailability } from "./update-store.js";
import { cancelledByUser } from "../passkeys/passkey-client.js";
import "./noyau-update.css";

const STEP_LABELS = {
  checks: trKey("Vérifications"), fetch: trKey("Récupération de l'étiquette"), verify: trKey("Vérification de la signature"),
  backup: trKey("Sauvegarde des données"), prepare: trKey("Copie de la version"), deps: trKey("Dépendances"),
  build: trKey("Construction de l'interface"), switch: trKey("Bascule"), restart: trKey("Redémarrage"),
  health: trKey("Contrôle de santé"), rollback: trKey("Retour à la version précédente"),
};
const POLL_MS = 1500;
const PAGE_LOADED = Date.now();
// Résultat à montrer : en cours, fini pendant que la page est ouverte, ou échec de moins de 24 h.
function showStatus(status) {
  if (!status) return false;
  if (status.state === "running") return true;
  const finished = Date.parse(status.finishedAt || "") || 0;
  return finished >= PAGE_LOADED - 5000 || (status.state !== "done" && Date.now() - finished < 24 * 3600_000);
}
const when = (value) => (value ? new Date(value).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : "");

// Notes de version : markdown sans HTML ni images (pas de pixel de suivi), liens ouverts à part.
const NOTE_COMPONENTS = { a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" /> };
export function ReleaseNotes({ text }) {
  if (!text?.trim()) return <p className="nyupd-muted">{tr("Pas de notes pour cette version.")}</p>;
  return <div className="nyupd-notes"><Markdown skipHtml disallowedElements={["img"]} unwrapDisallowed components={NOTE_COMPONENTS}>{text}</Markdown></div>;
}

/** Bandeau discret de la vue d'ensemble : seulement quand une version plus récente existe. */
export function UpdateBanner({ api }) {
  const [state, setState] = useState(null);
  useEffect(() => { api("/api/admin/update").then((data) => { setState(data); setUpdateAvailability(data); }, () => {}); }, [api]);
  if (!state?.available) return null;
  return <button type="button" className="nyupd-banner" onClick={() => openAdminSection("mise-a-jour")}>
    <span className="nyupd-dot" aria-hidden="true" />
    <span>{tr("Noyau {0} disponible", state.latest.version)}</span>
    <small>{tr("Tu as la {0}. Voir les nouveautés", state.current)}</small>
  </button>;
}

function Progress({ status }) {
  const steps = (status.steps || []).filter((step) => step.state !== "pending" || status.state === "running");
  return <ol className="nyupd-steps" aria-live="polite">
    {steps.map((step) => <li key={step.id} className={step.state}>
      <span className="nyupd-step-mark" aria-hidden="true" />
      <span>{STEP_LABELS[step.id] ? tr(STEP_LABELS[step.id]) : step.id}</span>
      {step.detail && step.state !== "running" && <small>{step.detail}</small>}
    </li>)}
  </ol>;
}

function Outcome({ status, onReload }) {
  if (status.state === "running") return null;
  if (status.state === "done") return <div className="nyupd-outcome ok" role="status"><strong>{tr("Noyau {0} est installé.", status.to)}</strong><span>{tr("Recharge la page pour utiliser la nouvelle version.")}</span><button type="button" className="nyadm-primary" onClick={onReload}>{tr("Recharger")}</button></div>;
  return <div className="nyupd-outcome danger" role="alert">
    <strong>{status.state === "rolled-back" ? tr("Échec : retour à Noyau {0}.", status.from) : tr("Mise à jour vers {0} non faite.", status.to)}</strong>
    <span>{status.error}</span>
    <small>{status.state === "rolled-back" ? tr("La version précédente tourne de nouveau. Le détail est dans le journal et dans update/update.log du dossier de données.") : tr("Rien n'a changé. Le détail est dans le journal.")}</small>
  </div>;
}

function Confirm({ api, data, sessions, onStarted }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const working = agentSummary(sessions).working;
  const start = async (proof) => {
    setBusy(true); setError("");
    try {
      const result = await api("/api/admin/update/apply", { method: "POST", body: JSON.stringify({ version: data.latest.version, ...proof }) });
      setPassword(""); setOpen(false);
      onStarted(result.status);
    } catch (failure) { setError(friendlyError(failure, tr)); } finally { setBusy(false); }
  };
  const withPasskey = async () => {
    setBusy(true); setError("");
    try {
      const prepared = await api("/api/admin/update/confirm/options", { method: "POST", body: "{}" });
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const response = await startAuthentication({ optionsJSON: prepared.options });
      await start({ passkey: { challengeId: prepared.challengeId, response } });
    } catch (failure) { if (!cancelledByUser(failure)) setError(friendlyError(failure, tr)); setBusy(false); }
  };
  if (!open) return <div className="nyupd-actions">
    <button type="button" className="nyadm-primary" onClick={() => setOpen(true)}>{tr("Mettre à jour vers {0}", data.latest.version)}</button>
  </div>;
  return <form className="nyupd-confirm" onSubmit={(event) => { event.preventDefault(); if (password) void start({ password }); }}>
    {working > 0 && <p className="nyupd-warn" role="alert">{trCount(working, "{0} agent au travail : le redémarrage coupe sa réponse en cours. Attends qu'il ait fini si tu peux.", "{0} agents au travail : le redémarrage coupe leur réponse en cours. Attends qu'ils aient fini si tu peux.")}</p>}
    <p>{tr("Noyau sera indisponible une à deux minutes pendant le redémarrage. Tes données sont sauvegardées avant, et la version actuelle revient toute seule en cas d'échec.")}</p>
    {data.confirm?.password && <label className="nyadm-field">{tr("Confirme ton mot de passe")}<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus /></label>}
    {error && <p className="nyadm-error" role="alert">{error}</p>}
    <div className="nyupd-actions">
      {data.confirm?.password && <button type="submit" className="nyadm-primary" disabled={!password || busy}>{busy ? tr("Lancement…") : tr("Confirmer et mettre à jour")}</button>}
      {data.confirm?.passkeys > 0 && <button type="button" className={data.confirm?.password ? "nyadm-ghost" : "nyadm-primary"} disabled={busy} onClick={withPasskey}>{tr("Confirmer avec une clé d'accès")}</button>}
      <button type="button" className="nyadm-ghost" disabled={busy} onClick={() => { setOpen(false); setError(""); setPassword(""); }}>{tr("Annuler")}</button>
    </div>
    {!data.confirm?.password && !data.confirm?.passkeys && <p className="nyupd-muted">{tr("Ton compte n'a ni mot de passe ni clé d'accès : ajoute-en un dans Réglages > Mon compte pour confirmer.")}</p>}
  </form>;
}

// Raisons envoyées en français par le serveur (release-update.js installKind) : traduites ici.
const KIND_REASONS = {
  docker: trKey("Noyau tourne dans un conteneur construit depuis le clone : mets le clone à jour et reconstruis l'image, depuis le dossier du clone."),
  npx: trKey("Noyau est lancé par npx : arrête-le puis relance la même commande, npx reprend la dernière version."),
  package: trKey("Ce dossier n'est pas un dépôt git : réinstalle avec l'installeur pour les mises à jour en un clic."),
  git: trKey("Les données sont dans le dossier de l'application : la bascule les emporterait. Déplace-les (NOYAU_DATA_DIR) avant de mettre à jour."),
};
function reasonText(install) {
  if (install.kind === "git-other") return install.origin ? tr("Ce dossier suit {0}, pas le dépôt officiel : pas de mise à jour en place (clone de développement ?).", install.origin) : tr("Ce dossier ne suit aucun dépôt distant : pas de mise à jour en place.");
  return KIND_REASONS[install.kind] ? tr(KIND_REASONS[install.kind]) : install.reason;
}

function NotInPlace({ install }) {
  return <div className="nyupd-manual">
    <p>{reasonText(install)}</p>
    {install.command && <Copy block>{install.command}</Copy>}
  </div>;
}

/** Section Administration > Mise à jour. */
export function UpdatePanel({ api, sessions, onFinished }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const timer = useRef(null);
  const apply = useCallback((next) => { setData(next); setUpdateAvailability(next); if (next.status) setStatus(next.status); }, []);
  useEffect(() => { api("/api/admin/update").then(apply, (failure) => setError(friendlyError(failure, tr))); }, [api, apply]);
  // Pendant la mise à jour : le serveur redémarre, les lectures échouent un moment, on continue.
  useEffect(() => {
    if (status?.state !== "running") return undefined;
    timer.current = setTimeout(() => { api("/api/admin/update/status").then((next) => setStatus(next.status || status), () => setStatus({ ...status })); }, POLL_MS);
    return () => clearTimeout(timer.current);
  }, [api, status]);
  // Fin du travail : relire l'état pour retirer l'annonce de la version désormais installée.
  const finished = status && status.state !== "running" ? status.state : "";
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  useEffect(() => { if (finished) { api("/api/admin/update").then(apply, () => {}); finishedRef.current?.(); } }, [api, apply, finished]);
  const check = async () => {
    setChecking(true); setError("");
    try { apply(await api("/api/admin/update/check", { method: "POST", body: "{}" })); } catch (failure) { setError(friendlyError(failure, tr)); } finally { setChecking(false); }
  };
  const save = async (change) => {
    setSaving(true); setError("");
    try { apply(await api("/api/admin/update/settings", { method: "PUT", body: JSON.stringify(change) })); } catch (failure) { setError(friendlyError(failure, tr)); } finally { setSaving(false); }
  };
  if (!data) return <section className="panel nyadm-card">{error ? <p className="nyadm-error" role="alert">{error}</p> : <AdminSkeleton kind="rows" count={3} />}</section>;
  const { settings, latest, install } = data;
  const running = status?.state === "running";
  return <div className="nyadm">
    <section className="panel nyadm-card nyupd">
      <header className="nyadm-head">
        <div>
          <strong>{data.available ? tr("Noyau {0} disponible", latest.version) : tr("Noyau {0}", data.current)}</strong>
          <p>{!settings.enabled ? tr("La vérification des nouvelles versions est coupée.")
            : data.available ? tr("Tu as la {0}. Publiée le {1}.", data.current, when(latest.publishedAt) || "—")
              : data.checkedAt ? tr("À jour. Dernière vérification : {0}.", when(data.checkedAt)) : tr("Pas encore vérifié.")}</p>
        </div>
        {settings.enabled && <button type="button" className="nyadm-ghost" disabled={checking || running} onClick={check}>{checking ? tr("Vérification…") : tr("Vérifier maintenant")}</button>}
      </header>
      {error && <p className="nyadm-error" role="alert">{error}</p>}
      {data.error && settings.enabled && <p className="nyupd-muted nyupd-pad">{tr("Dernière vérification impossible : {0}", data.error)}</p>}
      {showStatus(status) && <div className="nyupd-pad">
        {running && <p className="nyupd-live">{tr("Mise à jour vers Noyau {0} en cours…", status.to)}</p>}
        <Progress status={status} />
        <Outcome status={status} onReload={() => window.location.reload()} />
      </div>}
      {data.available && !running && <div className="nyupd-pad">
        <div className="nyupd-release-head">
          <strong>{latest.name}</strong>
          {latest.prerelease && <span className="nyadm-chip">{tr("Bêta")}</span>}
          {latest.url && <a href={latest.url} target="_blank" rel="noopener noreferrer">{tr("Voir sur GitHub")}</a>}
        </div>
        <ReleaseNotes text={latest.notes} />
        {install.inPlace && install.service ? <Confirm api={api} data={data} sessions={sessions} onStarted={setStatus} />
          : install.inPlace ? <NotInPlace install={{ reason: tr("Noyau ne tourne pas comme service : la mise à jour se lance dans un terminal, puis relance Noyau."), command: "noyau update" }} />
            : <NotInPlace install={install} />}
      </div>}
    </section>
    <section className="panel nyadm-card">
      <header className="nyadm-head"><div><strong>{tr("Vérification des nouvelles versions")}</strong>
        <p>{tr("Noyau demande à GitHub la dernière version publiée sur {0}, au démarrage puis toutes les 6 heures. La demande ne contient rien sur ton installation.", settings.repo)}</p></div>
        <button type="button" role="switch" aria-checked={settings.enabled} aria-label={tr("Vérifier les nouvelles versions")} disabled={saving || settings.lockedByEnv} className={`ny-switch nyupd-switch${settings.enabled ? " on" : ""}`} onClick={() => save({ enabled: !settings.enabled })}><span aria-hidden="true" /></button>
      </header>
      {settings.lockedByEnv && <p className="nyupd-muted nyupd-pad">{tr("Coupée par NOYAU_UPDATE_CHECK=0 dans l'environnement du serveur.")}</p>}
      <div className="nyupd-row">
        <div><strong>{tr("Canal")}</strong><small>{tr("Bêta propose aussi les préversions, moins éprouvées.")}</small></div>
        <MenuSelect className="setting-select" value={settings.channel} disabled={saving || !settings.enabled} label={tr("Canal des mises à jour")} onChange={(channel) => save({ channel })}
          options={[{ value: "stable", label: tr("Stable") }, { value: "beta", label: tr("Bêta") }]} />
      </div>
    </section>
  </div>;
}
