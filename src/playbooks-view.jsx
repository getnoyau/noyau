// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { LANGUAGE, tr, trCount } from "./i18n.js";
import { LockScreen, vaultSessions } from "./vault-view.jsx";
import { planCounts } from "../shared/playbook-plan.js";
import ReviewQueue from "./playbooks-reviews.jsx";
import { SERVICE_LOGOS } from "./service-logos.js";
import { findSkill, openSkill } from "./skill-links.js";
import { Modal } from "./ui/modal.jsx";
import "./vault.css";
import "./playbooks.css";

const COVERS = import.meta.glob("../playbooks/covers/*.{webp,png,jpg}", { eager: true, query: "?url", import: "default" });
const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");
const list = (value) => (Array.isArray(value) ? value : []);
const finished = (step) => ["done", "skipped"].includes(step.state);
const CATEGORY = { launch: tr("Lancer"), sell: tr("Vendre"), content: tr("Contenu"), support: tr("Support"), grow: tr("Grandir"), build: tr("Construire") };
const CATEGORY_ICON = { launch: "sparkle", sell: "budget", content: "video", support: "chat", grow: "gauge", build: "code" };
const SERVICES = {
  apple: "Apple", google: "Google", stripe: "Stripe", cloudflare: "Cloudflare", paddle: "Paddle", lemonsqueezy: "Lemon Squeezy", shopify: "Shopify",
  tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram", brevo: "Brevo", resend: "Resend", firebase: "Firebase", github: "GitHub",
  seedance: "Seedance", vercel: "Vercel", zernio: "Zernio", remotion: "Remotion", blender: "Blender",
};
const GATE_LABEL = { auto: tr("Auto"), approve: tr("Je valide"), manual: tr("Je le fais") };
const STATE_LABEL = { todo: tr("À faire"), doing: tr("En cours"), waiting: tr("À valider"), done: tr("Fait"), skipped: tr("Passé") };
// Caches kept between visits: coming back shows the last data at once, then refreshes.
// resume: the screen to reopen when coming back from a skill's page.
const cache = { catalog: null, runs: new Map(), todo: new Map(), skills: null, resume: null };
const seenFocus = new WeakSet();

function ServiceMarks({ services, limit = 5 }) {
  const items = list(services).slice(0, limit);
  if (!items.length) return null;
  return <span className="pb-marks">{items.map((id) => {
    const label = SERVICES[id] || id;
    const logo = SERVICE_LOGOS[id];
    return <span key={id} className={`pb-mark ${logo ? "logo" : ""}`} title={label} role="img" aria-label={label}>
      {logo ? <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d={logo} fill="currentColor" /></svg> : label.slice(0, 1).toUpperCase()}
    </span>;
  })}</span>;
}

function Cover({ card, large = false }) {
  const [broken, setBroken] = useState(false);
  const url = card.cover && COVERS[`../playbooks/covers/${card.cover}`];
  return <div className={`pb-cover ${large ? "large" : ""} cat-${card.category}`} aria-hidden="true">
    {url && !broken ? <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} /> : <span className="pb-cover-icon"><AppIcon name={CATEGORY_ICON[card.category] || "sparkle"} size={large ? 40 : 28} /></span>}
  </div>;
}

function Tips({ text }) {
  if (!pick(text)) return null;
  return <details className="pb-tips"><summary><AppIcon name="info" size={14} />{tr("Conseil")}</summary><p>{pick(text)}</p></details>;
}

function CopyText({ text }) {
  const [copied, setCopied] = useState(false);
  if (!pick(text)) return null;
  return <div className="pb-copy">
    <p>{pick(text)}</p>
    <button type="button" className="ghost" onClick={async () => { await writeClipboard(pick(text)); setCopied(true); setTimeout(() => setCopied(false), 1600); }}><AppIcon name={copied ? "check" : "copy"} size={14} />{copied ? tr("Copié") : tr("Copier")}</button>
  </div>;
}

// "N actions de ta part": the number shrinks visibly when answers or progress remove work.
function FounderCounter({ left, total }) {
  const previous = useRef(left);
  const [delta, setDelta] = useState(0);
  useEffect(() => {
    if (left < previous.current) { setDelta(left - previous.current); const timer = setTimeout(() => setDelta(0), 1800); previous.current = left; return () => clearTimeout(timer); }
    previous.current = left;
    return undefined;
  }, [left]);
  return <div className={`pb-counter ${left === 0 ? "clear" : ""}`} aria-live="polite">
    <strong>{left}</strong>
    <span>{left === 0 ? tr("Plus rien à faire de ta part") : trCount(left, "action de ta part", "actions de ta part")}{total > left ? <small>{tr("sur {0}", total)}</small> : null}</span>
    {delta < 0 && <em className="pb-delta">{delta}</em>}
  </div>;
}

function StageBar({ view, onGo }) {
  const prereqs = list(view.prerequisites);
  const prereqMet = prereqs.filter((item) => item.met).length;
  const stages = [
    ...(prereqs.length ? [{ id: "prereq", title: tr("Prérequis"), done: prereqMet, total: prereqs.length, complete: prereqMet === prereqs.length }] : []),
    ...list(view.stages).map((stage) => ({ ...stage, title: pick(stage.title) })),
  ];
  const current = view.stages.find((stage) => stage.id === view.currentStage);
  const next = current?.next;
  const who = next ? (next.who === "founder" ? tr("C'est à toi") : tr("L'agent s'en charge")) : "";
  return <section className="pb-stagebar" aria-label={tr("Avancement")}>
    <div className="pb-stagebar-head">
      <strong>{view.progress.percent}%</strong>
      <div className="pb-stagebar-track" role="progressbar" aria-valuenow={view.progress.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${view.progress.percent}%` }} /></div>
      <FounderCounter left={view.founder.left} total={view.founder.total} />
    </div>
    <ol className="pb-stages">
      {stages.map((stage) => <li key={stage.id} className={`${stage.complete ? "complete" : ""} ${stage.id === view.currentStage ? "current" : ""}`}>
        <span className="pb-stage-dot">{stage.complete ? <AppIcon name="check" size={12} /> : null}</span>
        <span className="pb-stage-name">{stage.title}</span>
        <small>{stage.done}/{stage.total}</small>
      </li>)}
    </ol>
    {next && <div className={`pb-blocker ${next.who === "founder" ? "mine" : ""}`}>
      <span><b>{tr("Prochaine étape")}</b> · {pick(next.title)}</span>
      <span className="pb-blocker-who">{next.ready ? who : tr("En attente d'une étape précédente")}</span>
      {next.who === "founder" && next.ready && <button type="button" className="primary" onClick={() => onGo(next.id)}>{tr("Y aller")}</button>}
    </div>}
    {!next && view.progress.percent === 100 && <div className="pb-blocker done"><span><b>{tr("Objectif atteint")}</b> · {pick(view.playbook.done)}</span></div>}
  </section>;
}

// An outline playbook names the main steps only: the agent works out the details at launch.
function CardBadges({ card }) {
  return <span className="pb-card-top">
    <span className="pb-chip">{CATEGORY[card.category]}</span>
    {card.level === "skeleton" && <span className="pb-chip pb-outline" title={tr("Les grandes étapes sont posées, l'agent précise les détails avec toi au lancement.")}>{tr("Esquisse")}</span>}
  </span>;
}

function Card({ card, onOpen }) {
  return <button type="button" className="pb-card" onClick={onOpen}>
    <Cover card={card} />
    <span className="pb-card-body">
      <CardBadges card={card} />
      <strong>{pick(card.title)}</strong>
      <span className="pb-card-summary">{pick(card.summary)}</span>
      <span className="pb-card-meta">
        {card.duration && <span><AppIcon name="clock" size={13} />{pick(card.duration)}</span>}
        <span><AppIcon name="people" size={13} />{trCount(card.founderActions, "{0} action de ta part", "{0} actions de ta part")}</span>
        <ServiceMarks services={card.services} />
      </span>
    </span>
  </button>;
}

// Skills are reusable know-how; the playbook names the ones its steps rely on, with where they stand.
function SkillsPanel({ card, skills, projectId, onOpenSkill }) {
  const items = list(card.skills);
  if (!items.length) return null;
  const stepTitle = (id) => pick(list(card.preview?.steps).find((step) => step.id === id)?.title);
  return <section className="pb-panel pb-skills">
    <h3>{tr("Skills")}</h3>
    <p className="pb-muted">{tr("Un skill est un savoir-faire réutilisable par tes agents ; ce playbook s'en sert pour atteindre son objectif sur ce projet.")}</p>
    <ul className="pb-plain">{items.map((skill) => {
      const ref = skills ? findSkill(skills, skill.name, projectId) : null;
      const state = ref ? "installed" : skill.builtin ? "builtin" : skills ? "absent" : null;
      const note = [
        !ref && skill.step && stepTitle(skill.step) ? tr("installé à l'étape « {0} »", stepTitle(skill.step)) : "",
        skill.when ? tr("selon tes réponses") : "",
      ].filter(Boolean).join(" · ");
      const name = <><AppIcon name="code" size={14} /><span>{skill.name}</span></>;
      return <li key={skill.name} className="pb-skill">
        <div className="pb-skill-main">
          {ref ? <button type="button" className="pb-skill-name" onClick={() => onOpenSkill(ref)}>{name}<AppIcon name="chevron" size={12} /></button>
            : skill.source ? <a className="pb-skill-name" href={skill.source} target="_blank" rel="noreferrer">{name}<AppIcon name="external" size={12} /></a>
              : <span className="pb-skill-name static">{name}</span>}
          {state && <span className={`pb-skill-state ${state}`}>{state === "installed" ? tr("Installé") : state === "builtin" ? tr("Fourni avec Claude Code") : tr("Non installé")}</span>}
        </div>
        <small>{pick(skill.why)}{note ? <> · <em>{note}</em></> : null}</small>
      </li>;
    })}</ul>
  </section>;
}

function Detail({ card, projects, projectId, onProject, onApply, busy, error, onBack, skills, onOpenSkill }) {
  const stages = list(card.stages);
  const steps = list(card.preview?.steps).filter((step) => step.kind !== "access");
  const byStage = stages.length ? stages.map((stage) => ({ ...stage, steps: steps.filter((step) => step.stage === stage.id) })).filter((stage) => stage.steps.length) : [{ id: "all", title: card.title, steps }];
  const validations = steps.filter((step) => step.gate === "approve" || step.kind === "manual" || step.kind === "founder");
  return <div className="pb-detail">
    <button type="button" className="ghost pb-back" onClick={onBack}><AppIcon name="chevron" size={14} />{tr("Catalogue")}</button>
    <header className="pb-detail-hero">
      <Cover card={card} large />
      <div>
        <CardBadges card={card} />
        <h2>{pick(card.title)}</h2>
        <p>{pick(card.summary)}</p>
        <dl className="pb-facts">
          {card.duration && <div><dt>{tr("Durée")}</dt><dd>{pick(card.duration)}</dd></div>}
          <div><dt>{tr("De ta part")}</dt><dd>{trCount(card.founderActions, "{0} action", "{0} actions")}</dd></div>
          <div><dt>{tr("Étapes")}</dt><dd>{card.steps}</dd></div>
          <div><dt>{tr("Auteur")}</dt><dd>{card.author} · v{card.version} · {card.license}</dd></div>
        </dl>
        <ServiceMarks services={card.services} limit={8} />
      </div>
    </header>
    <section className="pb-apply">
      <label><span>{tr("Projet")}</span>
        <select value={projectId || ""} onChange={(event) => onProject(event.target.value || null)}>
          {!projectId && <option value="">{tr("Choisir un projet")}</option>}
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </label>
      <button type="button" className="primary" disabled={!projectId || busy} onClick={onApply}>{busy ? tr("Préparation…") : tr("Appliquer au projet")}</button>
      {error && <p className="pb-error" role="alert">{error}</p>}
      <small>{tr("Rien n'est remplacé : l'inventaire du projet passe d'abord, les agents et automatisations en place sont repris.")}</small>
    </section>
    <div className="pb-detail-grid">
      <section className="pb-panel">
        <h3>{tr("Objectif")}</h3>
        <p>{pick(card.goal)}</p>
        <h3>{tr("Terminé quand")}</h3>
        <p>{pick(card.done)}</p>
        {list(card.warnings).map((warning, index) => <p key={index} className="pb-warning">{pick(warning)}</p>)}
      </section>
      <section className="pb-panel">
        <h3>{tr("Séance des accès")}</h3>
        <p className="pb-muted">{tr("Une seule séance guidée : lien, droits exacts, dépôt au Coffre et vérification immédiate. Rien n'est affiché.")}</p>
        <ul className="pb-plain">{list(card.preview?.access).map((item) => <li key={item.id}><ServiceMarks services={[item.service.toLowerCase()]} /><span>{pick(item.title) || item.service}{item.when ? <small> · {tr("selon tes réponses")}</small> : null}</span></li>)}</ul>
      </section>
      <section className="pb-panel wide">
        <h3>{tr("Étapes")}</h3>
        {byStage.map((stage) => <div key={stage.id} className="pb-preview-stage">
          <h4>{pick(stage.title)}</h4>
          <ul className="pb-plain">{stage.steps.map((step) => <li key={step.id}><span className={`pb-kind ${step.kind}`}>{step.kind === "auto" ? tr("Agent") : tr("Toi")}</span><span>{pick(step.title)}{step.when ? <small> · {tr("selon tes réponses")}</small> : null}</span></li>)}</ul>
        </div>)}
      </section>
      {validations.length > 0 && <section className="pb-panel">
        <h3>{tr("Ce que tu valides ou fais")}</h3>
        <ul className="pb-plain">{validations.map((step) => <li key={step.id}><span className={`pb-kind ${step.gate === "approve" ? "approve" : step.kind}`}>{step.gate === "approve" ? tr("Validation") : tr("Toi")}</span><span>{pick(step.title)}</span></li>)}</ul>
      </section>}
      <SkillsPanel card={card} skills={skills} projectId={projectId} onOpenSkill={onOpenSkill} />
      {list(card.stack).length > 0 && <section className="pb-panel">
        <h3>{tr("Stack conseillée")}</h3>
        <ul className="pb-plain pb-stack">{list(card.stack).map((item) => <li key={item.label}><b>{item.label}</b><span className="pb-muted">{pick(item.why)}</span></li>)}</ul>
      </section>}
    </div>
  </div>;
}

function Quiz({ view, card, onSave, onSkip, busy }) {
  const questions = list(view.playbook.settings).filter((setting) => setting.type === "choice" && list(setting.options).length);
  const [answers, setAnswers] = useState(() => ({ ...view.settings }));
  const [index, setIndex] = useState(0);
  const book = card ? { steps: list(card.preview?.steps), access: list(card.preview?.access), settings: questions } : null;
  const before = book ? planCounts(book, {}) : null;
  const now = book ? planCounts(book, answers) : null;
  const question = questions[index];
  const choose = (value) => {
    const next = { ...answers, [question.id]: value };
    setAnswers(next);
    if (index < questions.length - 1) setIndex(index + 1);
  };
  const last = index === questions.length - 1;
  return <section className="pb-quiz" aria-label={tr("Questions")}>
    <header>
      <span className="pb-muted">{tr("Question {0} sur {1}", index + 1, questions.length)}</span>
      {now && <span className="pb-quiz-count"><b>{trCount(now.founderActions, "{0} action de ta part", "{0} actions de ta part")}</b>{before.founderActions > now.founderActions && <s>{before.founderActions}</s>}<span className="pb-muted">· {trCount(now.steps, "{0} étape", "{0} étapes")}</span></span>}
    </header>
    <div className="pb-quiz-card">
      <h3>{pick(question.question)}</h3>
      <div className="pb-options">
        {list(question.options).map((option) => {
          const value = typeof option === "string" ? option : option.id;
          const recommended = value === question.recommend;
          return <button key={value} type="button" className={`pb-option ${answers[question.id] === value ? "selected" : ""}`} aria-pressed={answers[question.id] === value} onClick={() => choose(value)}>
            <span className="pb-option-head"><ServiceMarks services={option.services} />{recommended && <span className="pb-reco">{tr("Recommandé")}</span>}</span>
            <strong>{pick(option.label) || value}</strong>
            {recommended && pick(question.why) && <small>{pick(question.why)}</small>}
          </button>;
        })}
      </div>
      <button type="button" className="ghost pb-pick-for-me" onClick={() => choose(question.recommend ?? question.default)}><AppIcon name="sparkle" size={14} />{tr("Je ne sais pas, choisis pour moi")}</button>
    </div>
    <footer>
      <button type="button" className="ghost" disabled={index === 0} onClick={() => setIndex(index - 1)}>{tr("Précédent")}</button>
      {view.quizAt && <button type="button" className="ghost" onClick={onSkip}>{tr("Annuler")}</button>}
      {last
        ? <button type="button" className="primary" disabled={busy || questions.some((item) => answers[item.id] === undefined)} onClick={() => onSave(answers)}>{busy ? tr("Enregistrement…") : tr("Valider mes réponses")}</button>
        : <button type="button" className="primary" disabled={answers[question.id] === undefined} onClick={() => setIndex(index + 1)}>{tr("Suivant")}</button>}
    </footer>
    {view.quizAt && <p className="pb-muted pb-quiz-note">{tr("Ton avancement est gardé : une étape qui revient retrouve son état.")}</p>}
  </section>;
}

function Prerequisites({ view, onConfirm, onStart, busy }) {
  const prereqs = list(view.prerequisites);
  const inVault = list(view.access).filter((item) => item.present);
  const missing = prereqs.filter((item) => !item.met);
  return <section className="pb-prereqs">
    <h3>{tr("Avant de démarrer")}</h3>
    <ul className="pb-checklist">
      {prereqs.map((item) => <li key={item.id} className={item.met ? "met" : ""}>
        <span className="pb-check">{item.met ? <AppIcon name="check" size={14} /> : null}</span>
        <span className="pb-check-text"><strong>{pick(item.title)}</strong><small>{item.met ? tr("Déjà en place") : tr("Manquant")}</small></span>
        {!item.met && item.url && <a className="ghost pb-link" href={item.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("Ouvrir")}</a>}
        {!item.met && <button type="button" className="ghost" disabled={busy} onClick={() => onConfirm(item.id)}>{tr("C'est fait")}</button>}
      </li>)}
      {inVault.map((item) => <li key={`vault-${item.id}`} className="met">
        <span className="pb-check"><AppIcon name="check" size={14} /></span>
        <span className="pb-check-text"><strong>{pick(item.title) || item.service}</strong><small>{tr("Déjà au Coffre")}</small></span>
      </li>)}
    </ul>
    <footer>
      <span className="pb-muted">{missing.length ? trCount(missing.length, "{0} élément manque : tu peux démarrer quand même.", "{0} éléments manquent : tu peux démarrer quand même.") : tr("Tout est en place.")}</span>
      <button type="button" className="primary" onClick={onStart}>{tr("Démarrer")}</button>
    </footer>
  </section>;
}

const toBase64 = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

// Access session: values go from the form to the vault and the provider check, then the form is cleared. Nothing comes back.
function AccessSession({ api, project, view, focus, onRun }) {
  const items = list(view.access);
  const firstOpen = Math.max(0, items.findIndex((item) => !(item.present && item.ok !== false)));
  const [index, setIndex] = useState(() => { const focused = items.findIndex((item) => item.id === focus); return focused >= 0 ? focused : firstOpen; });
  const [vault, setVault] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const form = useRef(null);
  const base = `/api/projects/${encodeURIComponent(project.id)}/vault`;
  const vaultCall = useCallback((path, options = {}) => {
    const token = vaultSessions.get(project.id);
    return api(base + path, { ...options, headers: { ...(options.headers || {}), ...(token ? { "X-Noyau-Vault": token } : {}) } });
  }, [api, base, project.id]);
  useEffect(() => { vaultCall("/status").then(setVault).catch(() => setVault({ initialized: false, unlocked: false })); }, [vaultCall]);
  useEffect(() => { setResult(null); form.current?.reset(); }, [index]);
  const item = items[index];
  const unlocked = vault?.unlocked && vaultSessions.get(project.id);
  const verified = items.filter((entry) => entry.present && entry.ok !== false).length;
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setResult(null);
    try {
      const data = new FormData(event.currentTarget);
      const values = {};
      const files = [];
      for (const field of item.fields) {
        const value = data.get(field.name);
        if (field.file) { if (value && value.size) files.push({ name: field.name, data: await toBase64(value), mime: value.type || "application/octet-stream" }); }
        else if (typeof value === "string" && value.trim()) values[field.name] = value;
      }
      event.currentTarget.reset();
      const reply = await api(`/api/projects/${encodeURIComponent(project.id)}/playbooks/${encodeURIComponent(view.id)}/access/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "X-Noyau-Vault": vaultSessions.get(project.id) || "" }, body: JSON.stringify({ values, files }) });
      setResult(reply.result);
      onRun(reply.run);
    } catch (failure) {
      if (failure.status === 423) { vaultSessions.delete(project.id); setVault((current) => ({ ...current, unlocked: false })); }
      setResult({ ok: false, error: failure.message });
    } finally { setBusy(false); }
  };
  if (!items.length) return <section className="pb-panel"><p className="pb-muted">{tr("Aucun accès à donner pour ces réponses.")}</p></section>;
  if (!vault) return <section className="pb-panel pb-skeleton" aria-busy="true" />;
  if (!unlocked) return <section className="pb-access-lock">
    <p className="pb-muted">{tr("Les jetons vont directement au Coffre du projet : déverrouille-le pour la séance.")}</p>
    <div className="vault-view"><LockScreen initialized={vault.initialized} projectName={project.name} call={(path, options) => vaultCall(path, options)} onOpen={(reply) => { vaultSessions.set(project.id, reply.token); setVault({ ...vault, initialized: true, unlocked: true }); }} /></div>
  </section>;
  const state = item.present ? (item.ok === false ? "failed" : item.ok ? "ok" : "unchecked") : "missing";
  return <section className="pb-access">
    <nav className="pb-access-steps" aria-label={tr("Jetons")}>
      {items.map((entry, at) => <button key={entry.id} type="button" className={`${at === index ? "active" : ""} ${entry.present && entry.ok !== false ? "ok" : entry.ok === false ? "failed" : ""}`} onClick={() => setIndex(at)}>
        <span className="pb-check">{entry.present && entry.ok !== false ? <AppIcon name="check" size={12} /> : at + 1}</span><span>{entry.service}</span>
      </button>)}
      <small className="pb-muted">{tr("{0} sur {1} vérifiés", verified, items.length)}</small>
    </nav>
    <div className="pb-access-card">
      <header>
        <ServiceMarks services={[item.service.toLowerCase()]} />
        <div><h3>{pick(item.title) || item.service}</h3>{item.optional && <small className="pb-muted">{tr("Facultatif")}</small>}</div>
        {item.url && <a className="ghost pb-link" href={item.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("Ouvrir {0}", item.service)}</a>}
      </header>
      {item.scopes.length > 0 && <div className="pb-scopes"><b>{tr("Droits exacts à cocher")}</b><ul>{item.scopes.map((scope) => <li key={pick(scope)}>{pick(scope)}</li>)}</ul></div>}
      <Tips text={item.tips} />
      <form ref={form} onSubmit={submit} autoComplete="off" className="pb-access-form">
        {item.fields.map((field) => <label key={field.name}>
          <span>{pick(field.label) || field.name}<code>{field.name}</code></span>
          {field.file ? <input type="file" name={field.name} /> : <input type="password" name={field.name} autoComplete="new-password" spellCheck={false} placeholder={item.present ? tr("Déjà au Coffre : laisse vide pour garder") : ""} />}
        </label>)}
        <div className="pb-access-actions">
          <span className={`pb-access-state ${state}`}>{state === "ok" ? tr("Vérifié") : state === "failed" ? tr("Refusé par {0}", item.service) : state === "unchecked" ? tr("Au Coffre, pas encore vérifié") : tr("Pas encore donné")}</span>
          {index < items.length - 1 && <button type="button" className="ghost" onClick={() => setIndex(index + 1)}>{item.optional ? tr("Passer") : tr("Suivant")}</button>}
          <button type="submit" className="primary" disabled={busy}>{busy ? tr("Vérification…") : item.present ? tr("Vérifier") : tr("Enregistrer et vérifier")}</button>
        </div>
      </form>
      {result && <p className={`pb-result ${result.ok ? "ok" : "failed"}`} role="status">{result.ok ? tr("Accès vérifié{0}.", result.label ? ` : ${result.label}` : "") : result.error || tr("Vérification refusée.")}</p>}
    </div>
  </section>;
}

function ManualSession({ view, onStep, busy, reviewOf, onReview }) {
  const stageTitle = new Map(list(view.stages).map((stage) => [stage.id, pick(stage.title)]));
  const items = view.steps.filter((step) => step.kind !== "access" && !finished(step) && (step.owner === "founder" || (step.state === "waiting" && step.gate === "approve")));
  if (!items.length) return <section className="pb-panel"><p className="pb-muted">{tr("Rien à faire à la main pour l'instant.")}</p></section>;
  return <section className="pb-manual">
    <p className="pb-muted">{trCount(items.length, "Ce qu'aucune API ne peut faire, en une séance : {0} action.", "Ce qu'aucune API ne peut faire, en une séance : {0} actions.")}</p>
    {items.map((step) => <article key={step.id} className={`pb-manual-item ${step.ready ? "" : "later"}`}>
      <header>
        <span className="pb-chip">{stageTitle.get(step.stage) || ""}</span>
        <strong>{pick(step.title)}</strong>
        {!step.ready && <small className="pb-muted">{tr("Après : {0}", list(step.needs).map((id) => pick(view.steps.find((item) => item.id === id)?.title) || id).join(", "))}</small>}
      </header>
      {pick(step.detail) && <p>{pick(step.detail)}</p>}
      <CopyText text={step.copy} />
      <Tips text={step.tips} />
      <footer>
        {step.url && <a className="ghost pb-link" href={step.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("Ouvrir")}</a>}
        {step.state === "waiting" && step.gate === "approve" && reviewOf?.(step.id)
          ? <button type="button" className="primary" onClick={() => onReview(reviewOf(step.id))}><AppIcon name="eye" size={14} />{tr("Voir et valider")}</button>
          : step.state === "waiting" && step.gate === "approve"
          ? <><button type="button" className="ghost" disabled={busy} onClick={() => onStep(step.id, "doing")}>{tr("Renvoyer")}</button><button type="button" className="primary" disabled={busy} onClick={() => onStep(step.id, "done")}>{tr("Valider")}</button></>
          : <button type="button" className="primary" disabled={busy} onClick={() => onStep(step.id, "done")}>{tr("C'est fait")}</button>}
      </footer>
    </article>)}
  </section>;
}

function StepRow({ step, view, onStep, onGate, onAccess, busy, reviewOf, onReview }) {
  const who = step.kind === "access" || step.owner === "founder" ? tr("Toi") : step.gate === "approve" ? tr("Agent, puis toi") : tr("Agent");
  const waitingMe = step.state === "waiting" && step.gate === "approve";
  return <li className={`pb-step ${step.state} ${step.ready ? "" : "blocked"}`}>
    <span className={`pb-state ${step.state}`} title={STATE_LABEL[step.state]}>{step.state === "done" ? <AppIcon name="check" size={12} /> : null}</span>
    <div className="pb-step-body">
      <div className="pb-step-line">
        <strong>{pick(step.title)}</strong>
        <span className={`pb-who ${step.owner === "founder" || step.kind === "access" ? "mine" : ""}`}>{who}</span>
      </div>
      {pick(step.detail) && <p>{pick(step.detail)}</p>}
      {!step.ready && !finished(step) && <small className="pb-muted">{tr("Après : {0}", list(step.needs).map((id) => pick(view.steps.find((item) => item.id === id)?.title) || id).join(", "))}</small>}
      {step.note && <small className="pb-note">{step.note}</small>}
      <Tips text={step.tips} />
    </div>
    <div className="pb-step-actions">
      {step.kind === "auto" && !finished(step) && <select aria-label={tr("Point de contrôle")} value={step.gate} disabled={busy} onChange={(event) => onGate(step.id, event.target.value)}>
        {Object.entries(GATE_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>}
      {step.kind === "access" && !finished(step) && <button type="button" className="ghost" onClick={() => onAccess(step.access)}>{tr("Donner l'accès")}</button>}
      {waitingMe && (reviewOf?.(step.id)
        ? <button type="button" className="primary" onClick={() => onReview(reviewOf(step.id))}><AppIcon name="eye" size={14} />{tr("Voir et valider")}</button>
        : <button type="button" className="primary" disabled={busy} onClick={() => onStep(step.id, "done")}>{tr("Valider")}</button>)}
      {!waitingMe && step.kind !== "access" && step.owner === "founder" && !finished(step) && <button type="button" className="ghost" disabled={busy || !step.ready} onClick={() => onStep(step.id, "done")}>{tr("C'est fait")}</button>}
    </div>
  </li>;
}

function PlanList({ view, ...actions }) {
  const stages = list(view.stages);
  const groups = stages.map((stage) => ({ ...stage, steps: view.steps.filter((step) => (step.stage || stages[0]?.id) === stage.id || stage.id === "all") }));
  return <div className="pb-plan">
    {groups.map((stage) => <section key={stage.id} className={`pb-plan-stage ${stage.id === view.currentStage ? "current" : ""}`}>
      <h3>{pick(stage.title)}<small>{stage.done}/{stage.total}</small></h3>
      <ul>{stage.steps.map((step) => <StepRow key={step.id} step={step} view={view} {...actions} />)}</ul>
    </section>)}
    {view.hidden > 0 && <p className="pb-muted pb-hidden">{trCount(view.hidden, "{0} étape retirée par tes réponses.", "{0} étapes retirées par tes réponses.")}</p>}
  </div>;
}

function RemoveDialog({ view, onCancel, onConfirm, busy }) {
  const [keep, setKeep] = useState(true);
  const present = list(view.access).filter((item) => item.present);
  const [revoke, setRevoke] = useState(() => new Set());
  return <Modal className="pb-dialog" bodyClassName="pb-dialog-body" size="sm" tone="danger" phone="sheet" title={tr("Retirer « {0} »", pick(view.playbook.title))}
    onClose={onCancel} dismissible={!busy}
    actions={[
      { key: "cancel", label: tr("Annuler"), onClick: onCancel, disabled: busy },
      { key: "remove", label: tr("Retirer"), variant: "danger", busy, disabled: busy, onClick: () => onConfirm({ keep, revoke: [...revoke] }) },
    ]}>
    <label className="pb-radio"><input type="radio" checked={keep} onChange={() => setKeep(true)} /><span><b>{tr("Garder ce qui a été créé")}</b><small>{tr("Les automatisations du playbook sont mises en pause, les agents restent.")}</small></span></label>
    <label className="pb-radio"><input type="radio" checked={!keep} onChange={() => setKeep(false)} /><span><b>{tr("Tout supprimer")}</b><small>{tr("Les agents et automatisations créés par ce playbook sont arrêtés et supprimés. Ceux qui existaient avant restent.")}</small></span></label>
    {present.length > 0 && <div className="pb-revoke">
      <b>{tr("Jetons à retirer du Coffre")}</b>
      {present.map((item) => <label key={item.id} className="pb-radio">
        <input type="checkbox" checked={revoke.has(item.id)} onChange={() => setRevoke((current) => { const next = new Set(current); next.has(item.id) ? next.delete(item.id) : next.add(item.id); return next; })} />
        <span><b>{pick(item.title) || item.service}</b>{item.revokeUrl && <a href={item.revokeUrl} target="_blank" rel="noreferrer">{tr("Révoquer aussi chez {0}", item.service)}</a>}</span>
      </label>)}
    </div>}
  </Modal>;
}

const ackKey = (runId) => `noyau:playbook-started:${runId}`;
const readAck = (runId) => { try { return localStorage.getItem(ackKey(runId)) === "1"; } catch { return false; } };

function RunScreen({ api, project, runId, card, initial, focus, onBack, onChanged, reviewOf, onReview }) {
  const [view, setView] = useState(initial || null);
  const [tab, setTab] = useState(null);
  const [accessFocus, setAccessFocus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const base = `/api/projects/${encodeURIComponent(project.id)}/playbooks/${encodeURIComponent(runId)}`;
  const accept = useCallback((next) => { setView(next); onChanged?.(next); }, [onChanged]);
  useEffect(() => { api(base).then(accept).catch((failure) => setError(failure.message)); }, [api, base]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (work) => {
    setBusy(true); setError("");
    try { const next = await work(); if (next?.id) accept(next); return next; } catch (failure) { setError(failure.message); return null; } finally { setBusy(false); }
  };
  const patch = (body) => act(() => api(base, { method: "PATCH", body: JSON.stringify(body) }));
  const onStep = (stepId, state) => act(() => api(`${base}/steps/${encodeURIComponent(stepId)}`, { method: "POST", body: JSON.stringify({ state }) }));
  const onGate = (stepId, gate) => patch({ gates: { [stepId]: gate } });
  const openAccess = (id) => { setAccessFocus(id); setTab("access"); };
  useEffect(() => {
    if (!focus || !view) return;
    const step = view.steps.find((item) => item.id === focus);
    if (step?.kind === "access") openAccess(step.access);
    else if (view.access.some((item) => item.id === focus)) openAccess(focus);
    else setTab("manual");
  }, [focus, Boolean(view)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return <div className="pb-run">{error ? <p className="pb-error" role="alert">{error}</p> : <div className="pb-panel pb-skeleton" aria-busy="true" />}</div>;
  const quizCount = list(view.playbook.settings).filter((setting) => setting.type === "choice").length;
  const missingPrereqs = list(view.prerequisites).some((item) => !item.met);
  const screen = tab || (quizCount && !view.quizAt ? "quiz" : missingPrereqs && !readAck(view.id) ? "prereqs" : "plan");
  const accessMissing = list(view.access).filter((item) => !item.optional && !(item.present && item.ok !== false));
  const manualLeft = view.steps.filter((step) => step.kind !== "access" && !finished(step) && (step.owner === "founder" || (step.state === "waiting" && step.gate === "approve"))).length;
  const goStep = (stepId) => {
    const step = view.steps.find((item) => item.id === stepId);
    if (step?.kind === "access") openAccess(step.access); else setTab("manual");
  };
  const tabs = [
    ["plan", tr("Étapes")],
    ["access", accessMissing.length ? tr("Accès ({0})", accessMissing.length) : tr("Accès")],
    ["manual", manualLeft ? tr("Séance manuelle ({0})", manualLeft) : tr("Séance manuelle")],
    ...(list(view.prerequisites).length ? [["prereqs", tr("Prérequis")]] : []),
    ...(quizCount ? [["quiz", tr("Réponses")]] : []),
  ];
  return <div className="pb-run">
    <button type="button" className="ghost pb-back" onClick={onBack}><AppIcon name="chevron" size={14} />{tr("Playbooks")}</button>
    <header className="pb-run-head">
      <div>
        <h2>{pick(view.playbook.title)}</h2>
        <p className="pb-muted">{project.name}{view.status === "paused" ? ` · ${tr("En pause")}` : view.status === "done" ? ` · ${tr("Terminé")}` : ""}</p>
      </div>
      <div className="pb-run-actions">
        {view.status === "active" && !view.launchedAt && <button type="button" className="primary" disabled={busy || accessMissing.length > 0} title={accessMissing.length ? tr("Termine d'abord la séance des accès.") : ""} onClick={() => act(() => api(`${base}/launch`, { method: "POST" }).then((reply) => reply.run || reply))}>{tr("Lancer les agents")}</button>}
        <button type="button" className="ghost" disabled={busy} onClick={() => act(() => api(`${base}/inventory`, { method: "POST" }))}><AppIcon name="refresh" size={14} />{tr("Revérifier")}</button>
        {view.status !== "done" && <button type="button" className="ghost" disabled={busy} onClick={() => patch({ status: view.status === "paused" ? "active" : "paused" })}><AppIcon name={view.status === "paused" ? "play" : "pause"} size={14} />{view.status === "paused" ? tr("Reprendre") : tr("Pause")}</button>}
        <button type="button" className="ghost" onClick={() => setRemoving(true)}><AppIcon name="trash" size={14} />{tr("Retirer")}</button>
      </div>
    </header>
    {error && <p className="pb-error" role="alert">{error}</p>}
    <StageBar view={view} onGo={goStep} />
    <nav className="pb-tabs" role="tablist">
      {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={screen === id} className={screen === id ? "active" : ""} onClick={() => setTab(id)}>{label}</button>)}
    </nav>
    {screen === "quiz" && <Quiz key={view.quizAt || "first"} view={view} card={card} busy={busy} onSkip={() => setTab("plan")} onSave={async (settings) => { const next = await patch({ settings }); if (next) setTab(null); }} />}
    {screen === "prereqs" && <Prerequisites view={view} busy={busy} onConfirm={(id) => patch({ prerequisites: { [id]: true } })} onStart={() => { try { localStorage.setItem(ackKey(view.id), "1"); } catch {} setTab(accessMissing.length ? "access" : "plan"); }} />}
    {screen === "access" && <AccessSession api={api} project={project} view={view} focus={accessFocus} onRun={accept} />}
    {screen === "manual" && <ManualSession view={view} busy={busy} onStep={onStep} reviewOf={reviewOf} onReview={onReview} />}
    {screen === "plan" && <PlanList view={view} busy={busy} onStep={onStep} onGate={onGate} onAccess={openAccess} reviewOf={reviewOf} onReview={onReview} />}
    {removing && <RemoveDialog view={view} busy={busy} onCancel={() => setRemoving(false)} onConfirm={async (choice) => {
      const done = await act(() => api(base, { method: "DELETE", headers: { "X-Noyau-Vault": vaultSessions.get(project.id) || "" }, body: JSON.stringify(choice) }));
      if (done) { setRemoving(false); onChanged?.(null); onBack(); }
    }} />}
  </div>;
}

const TODO_ICON = { access: "lock", manual: "task", founder: "task", approve: "check", review: "eye" };

function FounderTodo({ items, onOpen }) {
  if (!items.length) return null;
  return <section className="pb-todo" aria-label={tr("À faire par toi")}>
    <h3>{tr("À faire par toi")}<small>{items.length}</small></h3>
    <ul>{items.slice(0, 6).map((item) => <li key={`${item.runId}-${item.kind}-${item.id}`}>
      <button type="button" disabled={!item.runId && item.kind !== "review"} onClick={() => onOpen(item)}>
        <span className="pb-todo-icon"><AppIcon name={TODO_ICON[item.kind] || "task"} size={14} /></span>
        <span className="pb-todo-text"><strong>{pick(item.title)}</strong><small>{pick(item.playbook)}{item.blocking ? ` · ${trCount(item.blocking, "bloque {0} étape", "bloque {0} étapes")}` : ""}{item.ready === false ? ` · ${tr("plus tard")}` : ""}</small></span>
      </button>
    </li>)}</ul>
  </section>;
}

function RunCard({ run, onOpen }) {
  const stage = run.stages.find((item) => item.id === run.currentStage);
  return <button type="button" className="pb-runcard" onClick={onOpen}>
    <span className="pb-runcard-top"><strong>{pick(run.playbook.title)}</strong><span className="pb-muted">{run.status === "paused" ? tr("En pause") : run.status === "done" ? tr("Terminé") : stage ? pick(stage.title) : ""}</span></span>
    <span className="pb-stagebar-track"><span style={{ width: `${run.progress.percent}%` }} /></span>
    <span className="pb-muted">{run.progress.percent}% · {run.founder.left ? trCount(run.founder.left, "{0} action de ta part", "{0} actions de ta part") : tr("Rien à faire de ta part")}</span>
  </button>;
}

export default function PlaybooksView({ api, projects = [], initialProjectId = null, focus = null }) {
  const [projectId, setProjectId] = useState(() => initialProjectId || projects[0]?.id || null);
  const [catalog, setCatalog] = useState(cache.catalog);
  const [runs, setRuns] = useState(() => cache.runs.get(projectId) || null);
  const [todo, setTodo] = useState(() => cache.todo.get(projectId) || []);
  const [category, setCategory] = useState("all");
  const [screen, setScreen] = useState(() => { const resume = cache.resume; cache.resume = null; if (focus) seenFocus.add(focus); return resume || (focus?.id ? { name: "detail", id: focus.id } : { name: "catalog" }); });
  const [skills, setSkills] = useState(cache.skills);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const project = projects.find((item) => item.id === projectId) || null;
  useEffect(() => { if (initialProjectId) setProjectId(initialProjectId); }, [initialProjectId]);
  useEffect(() => { if (focus?.id && !seenFocus.has(focus)) { seenFocus.add(focus); setScreen({ name: "detail", id: focus.id }); } }, [focus]);
  // Projects can arrive after the view mounts: pick the first one then, as on a direct load.
  useEffect(() => { if (!projectId && projects[0]?.id) setProjectId(projects[0].id); }, [projectId, projects]);
  useEffect(() => { api("/api/playbooks").then((reply) => { cache.catalog = reply.playbooks || []; setCatalog(cache.catalog); }).catch((failure) => setError(failure.message)); }, [api]);
  // Only the detail page needs installed skills; a profile without access simply shows no state.
  useEffect(() => {
    if (screen.name !== "detail") return;
    api("/api/skills").then((reply) => { cache.skills = reply; setSkills(reply); }).catch(() => {});
  }, [api, screen.name]);
  const refresh = useCallback(async () => {
    if (!projectId) return;
    const [runsReply, todoReply] = await Promise.all([api(`/api/projects/${encodeURIComponent(projectId)}/playbooks`), api(`/api/projects/${encodeURIComponent(projectId)}/todo-founder`)]);
    const active = list(runsReply.runs).filter((run) => run.status !== "removed");
    cache.runs.set(projectId, active); cache.todo.set(projectId, list(todoReply.items));
    setRuns(active); setTodo(list(todoReply.items));
  }, [api, projectId]);
  useEffect(() => { setRuns(cache.runs.get(projectId) || null); setTodo(cache.todo.get(projectId) || []); refresh().catch(() => {}); }, [projectId, refresh]);
  const cards = useMemo(() => list(catalog).filter((card) => category === "all" || card.category === category), [catalog, category]);
  const categories = useMemo(() => [...new Set(list(catalog).map((card) => card.category))], [catalog]);
  const cardOf = (id) => list(catalog).find((card) => card.id === id) || null;
  const apply = async (card) => {
    setBusy(true); setError("");
    try {
      const reply = await api(`/api/projects/${encodeURIComponent(projectId)}/playbooks`, { method: "POST", body: JSON.stringify({ playbookId: card.id }) });
      await refresh().catch(() => {});
      setScreen({ name: "run", runId: reply.run.id, initial: reply.run });
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  if (screen.name === "detail") {
    const card = cardOf(screen.id);
    if (card) return <div className="pb-view"><Detail card={card} projects={projects} projectId={projectId} onProject={setProjectId} busy={busy} error={error} onApply={() => apply(card)} skills={skills} onOpenSkill={(ref) => { cache.resume = { name: "detail", id: card.id }; openSkill(ref); }} onBack={() => { setError(""); setScreen({ name: "catalog" }); }} /></div>;
  }
  const reviewsWaiting = todo.filter((item) => item.kind === "review");
  const openRun = (runId, initial, focus) => setScreen({ name: "run", runId, initial, focus });
  if (screen.name === "reviews" && project) {
    return <div className="pb-view"><ReviewQueue key={project.id} api={api} project={project} focus={screen.focus} onChanged={() => refresh().catch(() => {})} onBack={() => setScreen(screen.back || { name: "catalog" })} /></div>;
  }
  if (screen.name === "run" && project) {
    const reviewOf = (stepId) => reviewsWaiting.find((item) => item.runId === screen.runId && item.stepId === stepId)?.id || null;
    return <div className="pb-view"><RunScreen key={screen.runId} api={api} project={project} runId={screen.runId} initial={screen.initial} focus={screen.focus} card={cardOf(screen.initial?.playbookId || list(runs).find((run) => run.id === screen.runId)?.playbookId)} onChanged={() => refresh().catch(() => {})} onBack={() => setScreen({ name: "catalog" })}
      reviewOf={reviewOf} onReview={(id) => setScreen({ name: "reviews", focus: id, back: { name: "run", runId: screen.runId, initial: list(runs).find((run) => run.id === screen.runId) } })} /></div>;
  }
  return <div className="pb-view">
    <header className="pb-head">
      <div>
        <h2>{tr("Playbooks")}</h2>
        <p className="pb-muted">{tr("Un objectif complet appliqué à un projet : prérequis, accès, étapes et validations, repris à tout moment.")}</p>
      </div>
      {projects.length > 0 && <div className="pb-head-actions">
        {project && <button type="button" className="ghost pb-rv-open" onClick={() => setScreen({ name: "reviews" })}><AppIcon name="eye" size={14} />{tr("À valider")}{reviewsWaiting.length > 0 && <span className="pb-count">{reviewsWaiting.length}</span>}</button>}
        <label className="pb-project"><span>{tr("Projet")}</span>
          <select value={projectId || ""} onChange={(event) => setProjectId(event.target.value || null)}>
            {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>}
    </header>
    {error && <p className="pb-error" role="alert">{error}</p>}
    {(list(runs).length > 0 || todo.length > 0) && <div className="pb-home-top">
      {list(runs).length > 0 && <section className="pb-running" aria-label={tr("En cours dans ce projet")}>
        <h3>{tr("En cours dans ce projet")}</h3>
        <div className="pb-runcards">{runs.map((run) => <RunCard key={run.id} run={run} onOpen={() => setScreen({ name: "run", runId: run.id, initial: run })} />)}</div>
      </section>}
      <FounderTodo items={todo} onOpen={(item) => (item.kind === "review" ? setScreen({ name: "reviews", focus: item.id }) : openRun(item.runId, list(runs).find((run) => run.id === item.runId), item.id))} />
    </div>}
    <nav className="pb-filters" aria-label={tr("Catégories")}>
      <button type="button" className={category === "all" ? "active" : ""} onClick={() => setCategory("all")}>{tr("Tout")}</button>
      {categories.map((id) => <button key={id} type="button" className={category === id ? "active" : ""} onClick={() => setCategory(id)}>{CATEGORY[id]}</button>)}
    </nav>
    {catalog === null ? <div className="pb-grid">{[0, 1, 2].map((index) => <div key={index} className="pb-card pb-skeleton" aria-busy="true" />)}</div>
      : <div className="pb-grid">{cards.map((card) => <Card key={card.id} card={card} onOpen={() => setScreen({ name: "detail", id: card.id })} />)}</div>}
  </div>;
}
