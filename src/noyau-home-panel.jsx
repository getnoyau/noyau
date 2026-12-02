// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { Copy, PhoneQr } from "./exposure-panel.jsx";
import { AdminSkeleton } from "./admin/admin-skeleton.jsx";
import { tr } from "./i18n.js";
import { isNativeBillingPlatform } from "./native-billing.js";
import "./noyau-home-panel.css";

// Administration › Accès depuis l'extérieur › Noyau Connect : appairer, voir l'état, couper ou désappairer le relais.
const PHASES = {
  online: { level: "ok", label: "En ligne" },
  connecting: { level: "", label: "Connexion…" },
  offline: { level: "warn", label: "Hors ligne, nouvel essai automatique" },
  off: { level: "", label: "Coupé" },
  payment: { level: "warn", label: "Abonnement inactif" },
  quota: { level: "warn", label: "Quota du mois atteint" },
  revoked: { level: "danger", label: "Retiré du compte" },
  error: { level: "danger", label: "Erreur" },
};
const DETAILS = {
  payment: "Le relais refuse la connexion : active ou renouvelle l'abonnement depuis ton compte Noyau Connect.",
  quota: "Le volume mensuel inclus est épuisé ; l'accès reprend au début du mois prochain.",
  revoked: "Cette machine a été retirée depuis le compte. Désappaire-la puis appaire-la de nouveau si besoin.",
  offline: "Le relais ne répond pas pour l'instant ; Noyau réessaie tout seul.",
};
const relayAccount = (status) => status?.relay || "";

export default function NoyauHomePanel({ api }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [hidden, setHidden] = useState(false);

  const load = useCallback(() => api("/api/noyau-home").then((data) => { setStatus(data); return data; }, (err) => {
    if (err.status === 403 || err.status === 404) setHidden(true);
    else setError(err.message || tr("Noyau Connect indisponible."));
  }), [api]);
  useEffect(() => { load(); }, [load]);
  // Rafraîchi vite pendant l'appairage et la connexion, lentement ensuite.
  useEffect(() => {
    if (!status) return undefined;
    const fast = ["pairing", "connecting", "offline"].includes(status.phase);
    const timer = setInterval(load, fast ? 2500 : 15000);
    return () => clearInterval(timer);
  }, [status?.phase, load]);

  const run = async (name, path, options) => {
    setBusy(name); setError("");
    try { setStatus(await api(path, options)); setConfirmUnpair(false); }
    catch (err) { setError(err.message || tr("Action impossible.")); }
    finally { setBusy(""); }
  };
  const post = (body) => ({ method: "POST", body: JSON.stringify(body || {}) });

  if (hidden) return null;
  if (!status) return <div className="xp"><section className="xp-detail nh" aria-busy="true"><h4>Noyau Connect</h4>{error ? <p className="xp-error" role="alert">{error}</p> : <AdminSkeleton kind="rows" count={2} />}</section></div>;
  const phase = PHASES[status.phase];

  return <div className="xp"><section className="xp-detail nh" id="noyau-home" aria-labelledby="nh-title">
    <div className="nh-head">
      <h4 id="nh-title">Noyau Connect</h4>
      {phase && <span className={`xp-chip ${phase.level}`} role="status">{tr(phase.label)}</span>}
    </div>

    {status.phase === "unpaired" && <>
      <p className="xp-note">{tr("Une adresse web à toi, sans VPN ni port ouvert : cette machine ouvre une connexion sortante vers Noyau Connect, qui te la rend accessible de partout, avec les notifications de l'application. Abonnement Noyau Connect requis.")}</p>
      {!isNativeBillingPlatform() && <p className="xp-note">{tr("14 jours gratuits sans carte bancaire, puis 7,50 €/mois ou 75 €/an, résiliable à tout moment. Le compte se crée par e-mail au moment de l'appairage.")}</p>}
      <div className="xp-actions"><button type="button" className="xp-primary" onClick={() => run("pair", "/api/noyau-home/pair", post({ name: status.name }))} disabled={Boolean(busy)}>{busy === "pair" ? tr("Préparation…") : tr("Appairer avec Noyau Connect")}</button></div>
    </>}

    {status.phase === "pairing" && status.pairing && <div className="nh-pairing">
      <PhoneQr value={status.pairing.approveUrl} />
      <div className="nh-pairing-body">
        <p className="xp-note">{tr("Scanne ce QR avec ton téléphone, ou ouvre ton compte Noyau Connect et saisis le code :")}</p>
        <strong className="nh-code" aria-label={tr("Code d'appairage")}>{status.pairing.code}</strong>
        <p className="xp-note">{tr("Avant de confirmer, vérifie que le compte affiche la même empreinte :")} <code>{status.pairing.fingerprint}</code></p>
        <Copy>{status.pairing.approveUrl}</Copy>
        <div className="xp-actions"><button type="button" className="xp-secondary" onClick={() => run("cancel", "/api/noyau-home/pair/cancel", post())} disabled={Boolean(busy)}>{tr("Annuler l'appairage")}</button></div>
      </div>
    </div>}

    {status.paired && <>
      {DETAILS[status.phase] && <p className="xp-note">{tr(DETAILS[status.phase])}</p>}
      {status.phase === "error" && status.error && <p className="xp-note">{status.error}</p>}
      {status.url && <div className="nh-pairing">
        <PhoneQr value={status.publicKey ? `${status.url}#nh-key=${status.publicKey}` : status.url} />
        <div className="nh-pairing-body">
          <p className="xp-note">{tr("Adresse de « {0} » via Noyau Connect, à ouvrir sur le téléphone ou dans l'application :", status.name)}</p>
          <Copy>{status.url}</Copy>
          <p className="xp-note">{tr("Empreinte de cette machine :")} <code>{status.fingerprint}</code></p>
        </div>
      </div>}
      {status.url && <p className="xp-note nh-e2e">
        {status.transport === "e2e" && <>{tr("Cette page passe par le chiffrement de bout en bout de l'application.")}{" "}</>}
        {tr("Via le navigateur, le relais peut techniquement lire le trafic ; l'application chiffre de bout en bout. Le QR code transmet la clé de cette machine à l'application.")}
      </p>}
      <div className="xp-actions">
        {status.enabled
          ? <button type="button" className="xp-secondary" onClick={() => run("toggle", "/api/noyau-home/enabled", post({ enabled: false }))} disabled={Boolean(busy)}>{busy === "toggle" ? tr("Coupure…") : tr("Couper l'accès")}</button>
          : <button type="button" className="xp-primary" onClick={() => run("toggle", "/api/noyau-home/enabled", post({ enabled: true }))} disabled={Boolean(busy) || status.phase === "revoked"}>{busy === "toggle" ? tr("Connexion…") : tr("Activer l'accès")}</button>}
        {confirmUnpair
          ? <><button type="button" className="xp-secondary nh-danger" onClick={() => run("unpair", "/api/noyau-home", { method: "DELETE" })} disabled={Boolean(busy)}>{busy === "unpair" ? tr("Désappairage…") : tr("Confirmer le désappairage")}</button><button type="button" className="xp-secondary" onClick={() => setConfirmUnpair(false)}>{tr("Annuler")}</button></>
          : <button type="button" className="xp-secondary" onClick={() => setConfirmUnpair(true)} disabled={Boolean(busy)}>{tr("Désappairer")}</button>}
      </div>
      {confirmUnpair && <p className="xp-note">{tr("L'adresse cessera de fonctionner et cette machine oubliera sa clé. Il faudra l'appairer de nouveau.")}</p>}
    </>}
    {status.entitlement && <p className="xp-note">
      {tr("Abonnement :")}{" "}
      <strong>{status.entitlement.status === "trialing" ? tr("Essai gratuit") : status.entitlement.active ? tr("Actif") : tr("Inactif")}</strong>
      {status.entitlement.plan ? ` · ${status.entitlement.plan === "yearly" ? tr("Annuel · 75 €/an") : tr("Mensuel · 7,50 €/mois")}` : ""}
      {status.entitlement.periodEnd ? ` · ${tr("jusqu'au {0}", new Date(status.entitlement.periodEnd).toLocaleDateString())}` : ""}
    </p>}
    {isNativeBillingPlatform() ? (
      <p className="xp-note nh-account">
        {tr("Abonnement et restauration des achats : écran d'accueil de l'application › Trouver mon instance.")}
      </p>
    ) : relayAccount(status) && (
      <p className="xp-note nh-account">{tr("Compte, abonnement et machines :")} <a href={relayAccount(status)} target="_blank" rel="noreferrer">{relayAccount(status).replace(/^https?:\/\//, "")}</a></p>
    )}
    {error && <p className="xp-error" role="alert">{error}</p>}
  </section></div>;
}
