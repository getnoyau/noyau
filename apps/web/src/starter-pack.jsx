// SPDX-License-Identifier: AGPL-3.0-only
// Starter pack (docs/skills-catalogue.md): the project kind preselects certified skills, permissions, finish checks and the
// second AI review. Creation: the choice is applied once the project exists. Settings: proposal from the project's folder.
import React, { useEffect, useState } from "react";
import { tr } from "./i18n.js";
import "./starter-pack.css";

export const KIND_LABEL = {
  "web-app": "starterPack.kindWebApp",
  website: "starterPack.kindWebsite",
  api: "starterPack.kindApi",
  mobile: "starterPack.kindMobile",
  scripts: "starterPack.kindScripts",
  "non-code": "starterPack.kindNonCode",
};
const PRESET_LABEL = { safe: "guardrails.presetSafe", auto: "guardrails.presetAuto", free: "guardrails.presetFree" };

const offersReviewRules = (pack) => Boolean(pack?.skills.includes("review-rules"));

/** Choice for a kind: every skill of its pack kept, checks and review on. */
export function packChoice(kind, pack) {
  return { kind, skills: pack ? [...pack.skills] : [], rules: Boolean(pack), review: Boolean(pack?.review), reviewRules: offersReviewRules(pack) };
}

/** Body of POST /api/projects/:id/starter-pack for a choice; null when nothing was kept. */
export function packBody(choice, pack, { withPreset = false } = {}) {
  if (!choice?.kind || !pack) return null;
  const body = {};
  if (choice.skills.length) body.skills = choice.skills;
  if (choice.rules) body.rules = true;
  if (choice.review && pack.review) body.review = pack.review;
  if (choice.reviewRules && offersReviewRules(pack)) body.reviewRules = true;
  if (withPreset && pack.preset) body.preset = pack.preset;
  return Object.keys(body).length ? body : null;
}

function checksLabel(rules) {
  if (rules === undefined) return tr("starterPack.checksWhenFound");
  if (!rules) return tr("starterPack.checksNone");
  const parts = [rules.tests && tr("starterPack.checkTests"), rules.build && tr("starterPack.checkBuild"), ...(rules.commands || [])].filter(Boolean);
  return parts.length ? tr("starterPack.checksFound", parts.join(", ")) : tr("starterPack.checksNone");
}

/**
 * kinds, packs = { kind: { skills, preset, review } }, skills = [{ id, title, description }]; value = packChoice(...) or null.
 * finishRules: the checks found in the project folder (settings), or undefined at creation.
 * hasReviewRules: the folder already has a REVIEW.md, which is never replaced.
 */
export function StarterPackFields({ kinds, packs, skills, value, onChange, finishRules, installed = {}, hasReviewRules = false, presetNote = true }) {
  const pack = value?.kind ? packs[value.kind] : null;
  const byId = Object.fromEntries(skills.map((skill) => [skill.id, skill]));
  const toggleSkill = (id, on) => onChange({ ...value, skills: on ? [...value.skills, id] : value.skills.filter((item) => item !== id) });
  const hasRules = finishRules === undefined || Boolean(finishRules && (finishRules.tests || finishRules.build || finishRules.commands?.length));
  return <div className="spk-fields" data-testid="starter-pack">
    <fieldset className="spk-kinds">
      <legend>{tr("starterPack.kindQuestion")}</legend>
      <div className="spk-kind-list" role="radiogroup">
        {[null, ...kinds].map((kind) => (
          <label key={kind || "none"} className={(value?.kind || null) === kind ? "active" : ""}>
            <input type="radio" name="starter-pack-kind" checked={(value?.kind || null) === kind} onChange={() => onChange(kind ? packChoice(kind, packs[kind]) : null)} />
            <span>{kind ? tr(KIND_LABEL[kind]) : tr("starterPack.kindNone")}</span>
          </label>
        ))}
      </div>
    </fieldset>
    {pack && <>
      <fieldset className="spk-group">
        <legend>{tr("starterPack.skillsTitle")}</legend>
        {pack.skills.map((id) => (
          <label key={id} className="spk-check">
            <input type="checkbox" checked={value.skills.includes(id)} onChange={(event) => toggleSkill(id, event.target.checked)} />
            <span><strong>{byId[id]?.title || id}{installed[id] && <em className="spk-tag">{tr("starterPack.alreadyOn")}</em>}</strong><small>{byId[id]?.description || ""}</small></span>
          </label>
        ))}
      </fieldset>
      <fieldset className="spk-group">
        <legend>{tr("starterPack.rulesTitle")}</legend>
        <label className="spk-check">
          <input type="checkbox" checked={value.rules} disabled={!hasRules} onChange={(event) => onChange({ ...value, rules: event.target.checked })} />
          <span><strong>{tr("starterPack.checks")}</strong><small>{checksLabel(finishRules)}</small></span>
        </label>
        {pack.review && <label className="spk-check">
          <input type="checkbox" checked={value.review} onChange={(event) => onChange({ ...value, review: event.target.checked })} />
          <span><strong>{tr("starterPack.review")}</strong><small>{tr(pack.review === "suggest" ? "starterPack.reviewSuggest" : "starterPack.reviewMain")}</small></span>
        </label>}
        {offersReviewRules(pack) && <label className="spk-check">
          <input type="checkbox" checked={value.reviewRules && !hasReviewRules} disabled={hasReviewRules} onChange={(event) => onChange({ ...value, reviewRules: event.target.checked })} />
          <span><strong>{tr("starterPack.reviewRules")}</strong><small>{tr(hasReviewRules ? "starterPack.reviewRulesThere" : "starterPack.reviewRulesHint")}</small></span>
        </label>}
        {presetNote && pack.preset && <p className="spk-note">{tr("starterPack.presetNote", tr(PRESET_LABEL[pack.preset] || pack.preset))}</p>}
      </fieldset>
    </>}
  </div>;
}

/** Project settings: proposal from the project's folder, applied with one button. */
export function StarterPackPanel({ api, projectId, onApplied }) {
  const [offer, setOffer] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [choice, setChoice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const base = `/api/projects/${encodeURIComponent(projectId)}/starter-pack`;

  useEffect(() => {
    let live = true;
    Promise.all([api("/api/starter-packs"), api(base)]).then(([packs, found]) => {
      if (!live) return;
      setOffer(packs); setProposal(found); setChoice(packChoice(found.suggested, packs.packs[found.suggested]));
    }, (failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [api, base]);

  if (error && !offer) return <p className="form-error" role="alert">{error}</p>;
  if (!offer || !proposal) return null;
  const pack = choice?.kind ? offer.packs[choice.kind] : null;
  const body = packBody(proposal.hasReviewRules ? { ...choice, reviewRules: false } : choice, pack, { withPreset: true });
  async function apply() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api(base, { method: "POST", body: JSON.stringify(body) });
      const failed = (result.results || []).filter((item) => !item.ok);
      setNotice(failed.length ? tr("starterPack.appliedWithErrors", failed.map((item) => `${item.id}: ${item.error}`).join("; ")) : tr("starterPack.applied"));
      const turnedOn = (result.results || []).filter((item) => item.ok).map((item) => [item.id, {}]);
      setProposal((current) => ({ ...current, hasReviewRules: current.hasReviewRules || turnedOn.some(([id]) => id === "REVIEW.md"), installed: { ...(current.installed || {}), ...Object.fromEntries(turnedOn) } }));
      onApplied?.(result.project);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <div className="spk-panel">
    {proposal.pack.stacks?.length > 0 && <p className="spk-note">{tr("starterPack.detected", proposal.pack.stacks.join(", "), tr(KIND_LABEL[proposal.suggested]))}</p>}
    <StarterPackFields kinds={offer.kinds} packs={offer.packs} skills={offer.skills} value={choice} onChange={setChoice}
      finishRules={proposal.pack.finishRules} installed={proposal.installed || {}} hasReviewRules={Boolean(proposal.hasReviewRules)} />
    <div className="spk-actions">
      <button type="button" className="primary" disabled={!body || busy} onClick={apply} data-testid="starter-pack-apply">{busy ? tr("common.saving") : tr("starterPack.apply")}</button>
      {notice && <span className="spk-done" role="status">{notice}</span>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
