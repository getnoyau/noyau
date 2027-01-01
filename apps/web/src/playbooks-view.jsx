// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { LANGUAGE, LOCALE, tr, trCount } from "./i18n.js";
import { LockScreen, vaultSessions } from "./vault-view.jsx";
import { isQuestion, planCounts } from "../../../packages/shared/playbook-plan.js";
import AccountForm from "./playbook-account-form.jsx";
import ReviewQueue from "./playbooks-reviews.jsx";
import RehearsalPanel from "./playbook-rehearsal.jsx";
import { RunBrowsers, useRunBrowsers } from "./playbook-run-browser.jsx";
import { ProjectFolderPrompt } from "./playbook-folder.jsx";
import { QuestionCard, RunQuestions } from "./playbook-run-questions.jsx";
import { agentPhase } from "./playbook-run-agent-live.jsx";
import { SERVICE_LOGOS } from "./service-logos.js";
import { findSkill, openSkill } from "./skill-links.js";
import { Modal } from "./ui/modal.jsx";
import { ProjectMenu } from "./playbook-project-menu.jsx";
import { PageActions } from "./shell/page-head.jsx";
import CommentsPanel from "./views/comments/comments-panel.jsx";
import { Button } from "./ui/button.jsx";
import { EmptyState } from "./ui/empty-state.jsx";
import { SearchField } from "./ui/search-field.jsx";
import { Segmented } from "./ui/segmented.jsx";
import { indexPlaybooks, searchPlaybooks } from "./playbook-search.js";
import { AccessCreate, KeyAlsoUse } from "./access-create.jsx";
import { AgentWork, Moments } from "./playbook-moments.jsx";
import { ReadyAccounts, VaultUnlock, isGiven, isWaiting } from "./playbook-pending.jsx";
import { CHROME_EXTENSION_GUIDE_URL, openChromeSettings } from "./chrome-agents.jsx";
import { openComputerSetup } from "./screen-control/setup-store.js";
import "./vault.css";
import "./playbooks.css";
import { QuotaForecast } from "./quota-forecast.jsx";

const COVERS = import.meta.glob("../../../playbooks/covers/*.{webp,png,jpg}", { eager: true, query: "?url", import: "default" });
const pick = (text) => (typeof text === "string" ? text : text?.[LANGUAGE] || text?.en || text?.fr || "");
const list = (value) => (Array.isArray(value) ? value : []);
// The project last picked in this view, when it still exists.
const PROJECT_STORE = "noyau:playbooks-project";
function rememberedProject(projects) {
  try { const id = localStorage.getItem(PROJECT_STORE); return projects.some((item) => item.id === id) ? id : null; } catch { return null; }
}
const finished = (step) => ["done", "skipped"].includes(step.state);
// What a check can find: steps done, prerequisites met, access in the vault.
const foundCount = (view) => list(view.steps).filter(finished).length + list(view.prerequisites).filter((item) => item.met).length + list(view.access).filter((item) => item.present).length;
const CATEGORY = { launch: tr("common.launch"), sell: tr("playbooks.sell"), content: tr("common.content"), support: tr("playbooks.support"), grow: tr("playbooks.grow"), build: tr("playbooks.build") };
const CATEGORY_ICON = { launch: "sparkle", sell: "budget", content: "video", support: "chat", grow: "gauge", build: "code" };
const SERVICES = {
  apple: "Apple", google: "Google", stripe: "Stripe", cloudflare: "Cloudflare", paddle: "Paddle", lemonsqueezy: "Lemon Squeezy", shopify: "Shopify",
  tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram", x: "X", facebook: "Facebook", linkedin: "LinkedIn", brevo: "Brevo", resend: "Resend", firebase: "Firebase", github: "GitHub",
  seedance: "Seedance", vercel: "Vercel", zernio: "Zernio", remotion: "Remotion", blender: "Blender",
};
const GATE_LABEL = { auto: tr("common.auto"), approve: tr("playbooks.iApprove"), manual: tr("playbooks.iDo") };
const STATE_LABEL = { todo: tr("common.do"), doing: tr("common.progress"), waiting: tr("common.review"), failed: tr("playbooks.failedState"), done: tr("common.doneTaskState"), skipped: tr("playbooks.skipped") };
// Caches kept between visits: coming back shows the last data at once, then refreshes.
// resume: the screen to reopen when coming back from a skill's page.
const cache = { catalog: null, runs: new Map(), todo: new Map(), marks: new Map(), suggested: new Map(), skills: null, resume: null, unsavedAnswers: new Map() };
const seenFocus = new WeakSet();
const RUN_POLL_MS = 6000;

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
  const url = card.cover && COVERS[`../../../playbooks/covers/${card.cover}`];
  return <div className={`pb-cover ${large ? "large" : ""} cat-${card.category}`} aria-hidden="true">
    {url && !broken ? <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} /> : <span className="pb-cover-icon"><AppIcon name={CATEGORY_ICON[card.category] || "sparkle"} size={large ? 40 : 28} /></span>}
  </div>;
}

function Tips({ text }) {
  if (!pick(text)) return null;
  return <details className="pb-tips"><summary><AppIcon name="info" size={14} />{tr("playbooks.tipAdvice")}</summary><p>{pick(text)}</p></details>;
}

function CopyText({ text }) {
  const [copied, setCopied] = useState(false);
  if (!pick(text)) return null;
  return <div className="pb-copy">
    <p>{pick(text)}</p>
    <button type="button" className="ghost" onClick={async () => { await writeClipboard(pick(text)); setCopied(true); setTimeout(() => setCopied(false), 1600); }}><AppIcon name={copied ? "check" : "copy"} size={14} />{copied ? tr("common.copied") : tr("common.copy")}</button>
  </div>;
}

// "N actions de ta part": the number shrinks visibly when answers or progress remove work.
function FounderCounter({ left, total, minutes = 0 }) {
  const previous = useRef(left);
  const [delta, setDelta] = useState(0);
  useEffect(() => {
    if (left < previous.current) { setDelta(left - previous.current); const timer = setTimeout(() => setDelta(0), 1800); previous.current = left; return () => clearTimeout(timer); }
    previous.current = left;
    return undefined;
  }, [left]);
  return <div className={`pb-counter ${left === 0 ? "clear" : ""}`} aria-live="polite">
    <strong>{left}</strong>
    <span>{left === 0 ? tr("playbooks.nothingLeftDo") : trCount(left, "playbooks.action", "playbooks.actions")}{total > left ? <small>{tr("playbooks.of", total)}</small> : null}{left > 0 && minutes > 0 ? <small data-testid="pb-minutes">{tr("playbooks.minutes", minutes)}</small> : null}</span>
    {delta < 0 && <em className="pb-delta">{delta}</em>}
  </div>;
}

// waiting: a run agent waits on the founder right now ({ todo, sessionId }): the banner says it's their turn.
function StageBar({ view, onGo, waiting = null, idleAgent = null, onAllow = null }) {
  const prereqs = list(view.prerequisites);
  const prereqMet = prereqs.filter((item) => item.met).length;
  const stages = [
    ...(prereqs.length ? [{ id: "prereq", title: tr("playbooks.prerequisites"), done: prereqMet, total: prereqs.length, complete: prereqMet === prereqs.length }] : []),
    ...list(view.stages).map((stage) => ({ ...stage, title: pick(stage.title) })),
  ];
  const current = view.stages.find((stage) => stage.id === view.currentStage);
  const next = current?.next;
  const agentStopped = Boolean(idleAgent && next && next.who !== "founder");
  const who = next ? (next.who === "founder" ? tr("playbooks.turn") : agentStopped ? tr("playbooks.agentStopped") : tr("playbooks.agentHandles")) : "";
  return <section className="pb-stagebar" aria-label={tr("playbooks.progress")}>
    <div className="pb-stagebar-head">
      <strong>{view.progress.percent}%</strong>
      <div className="pb-stagebar-track" role="progressbar" aria-valuenow={view.progress.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${view.progress.percent}%` }} /></div>
      <FounderCounter left={view.founder.left} total={view.founder.total} minutes={view.founder.minutes} />
    </div>
    <ol className="pb-stages">
      {stages.map((stage) => <li key={stage.id} className={`${stage.complete ? "complete" : ""} ${stage.id === view.currentStage ? "current" : ""}`}>
        <span className="pb-stage-dot">{stage.complete ? <AppIcon name="check" size={12} /> : null}</span>
        <span className="pb-stage-name">{stage.title}</span>
        <small>{stage.done}/{stage.total}</small>
      </li>)}
    </ol>
    {waiting && <div className="pb-blocker mine" data-testid="playbook-your-turn">
      <span><b>{tr("playbooks.turn")}</b>{waiting.todo ? ` · ${waiting.todo}` : ""}</span>
      {waiting.allowSite
        ? <button type="button" className="primary" data-testid="playbook-banner-allow" onClick={() => onAllow?.(waiting)}><AppIcon name="lock" size={14} />{tr("playbooks.allowSite")}</button>
        : <button type="button" className="primary" onClick={() => document.querySelector(waiting.questionId ? `[data-question="${CSS.escape(waiting.questionId)}"]` : `[data-session="${CSS.escape(waiting.sessionId)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>{waiting.questionId ? tr("playbooks.questionAnswerNow") : tr("playbooks.goThere")}</button>}
    </div>}
    {!waiting && next && <div className={`pb-blocker ${next.who === "founder" ? "mine" : ""}`}>
      <span><b>{tr("playbooks.nextStep")}</b> · {pick(next.title)}</span>
      <span className="pb-blocker-who">{next.ready ? who : tr("playbooks.waitingEarlierStep")}</span>
      {next.who === "founder" && next.ready && <button type="button" className="primary" onClick={() => onGo(next.id)}>{tr("playbooks.goThere")}</button>}
    </div>}
    {!next && view.progress.percent === 100 && <div className="pb-blocker done"><span><b>{tr("playbooks.goalReached")}</b> · {pick(view.playbook.done)}</span></div>}
  </section>;
}

// An outline playbook names the main steps only: the agent works out the details at launch.
function CardBadges({ card, mark, isSuggested = false }) {
  return <span className="pb-card-top">
    <span className="pb-chip">{CATEGORY[card.category]}</span>
    {isSuggested && <span className="pb-chip is-suggested" data-testid="pb-card-suggested">{tr("playbooks.suggested")}</span>}
    {mark && <span className={`pb-chip pb-mark-chip is-${mark}`}>{tr(mark === "done" ? "playbooks.markedDone" : "playbooks.markedHidden")}</span>}
    {card.level === "skeleton" && <span className="pb-chip pb-outline" title={tr("playbooks.mainStepsSetAgentWorks")}>{tr("playbooks.outline")}</span>}
  </span>;
}

// mark = "done" | "hidden" | undefined; onMark(null) puts the card back in the catalog.
function MarkActions({ card, mark, onMark }) {
  if (!onMark) return null;
  const title = pick(card.title);
  return <span className="pb-card-marks">
    {mark ? <button type="button" className="pb-card-mark" onClick={() => onMark(null)} aria-label={tr("playbooks.unmarkCard", title)} data-testid="pb-card-unmark"><AppIcon name="refresh" size={12} />{tr("playbooks.unmark")}</button>
      : <>
        <button type="button" className="pb-card-mark" onClick={() => onMark("done")} aria-label={tr("playbooks.markDoneCard", title)} data-testid="pb-card-done"><AppIcon name="check" size={12} />{tr("playbooks.markDone")}</button>
        <button type="button" className="pb-card-mark" onClick={() => onMark("hidden")} aria-label={tr("playbooks.markHiddenCard", title)} data-testid="pb-card-hide"><AppIcon name="archive" size={12} />{tr("playbooks.markHidden")}</button>
      </>}
  </span>;
}

function Card({ card, onOpen, mark, onMark, isSuggested = false }) {
  return <div className={`pb-card-wrap ${mark ? `is-${mark}` : ""}`}>
    <PlainCard card={card} onOpen={onOpen} mark={mark} isSuggested={isSuggested} />
    <MarkActions card={card} mark={mark} onMark={onMark} />
  </div>;
}

function PlainCard({ card, onOpen, mark, isSuggested }) {
  return <button type="button" className="pb-card" onClick={onOpen}>
    <Cover card={card} />
    <span className="pb-card-body">
      <CardBadges card={card} mark={mark} isSuggested={isSuggested} />
      <strong>{pick(card.title)}</strong>
      <span className="pb-card-summary">{pick(card.summary)}</span>
      <span className="pb-card-meta">
        {card.duration && <span><AppIcon name="clock" size={13} />{pick(card.duration)}</span>}
        <span><AppIcon name="people" size={13} />{trCount(card.founderActions, "playbooks.action3", "playbooks.actions3")}</span>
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
    <h3>{tr("common.skills")}</h3>
    <p className="pb-muted">{tr("playbooks.skillReusableKnowHowAgents")}</p>
    <ul className="pb-plain">{items.map((skill) => {
      const ref = skills ? findSkill(skills, skill.name, projectId) : null;
      const state = ref ? "installed" : skill.builtin ? "builtin" : skills ? "absent" : null;
      const note = [
        !ref && skill.step && stepTitle(skill.step) ? tr("playbooks.installedStep", stepTitle(skill.step)) : "",
        skill.when ? tr("playbooks.dependsAnswers") : "",
      ].filter(Boolean).join(" · ");
      const name = <><AppIcon name="code" size={14} /><span>{skill.name}</span></>;
      return <li key={skill.name} className="pb-skill">
        <div className="pb-skill-main">
          {ref ? <button type="button" className="pb-skill-name" onClick={() => onOpenSkill(ref)}>{name}<AppIcon name="chevron" size={12} /></button>
            : skill.source ? <a className="pb-skill-name" href={skill.source} target="_blank" rel="noreferrer">{name}<AppIcon name="external" size={12} /></a>
              : <span className="pb-skill-name static">{name}</span>}
          {state && <span className={`pb-skill-state ${state}`}>{state === "installed" ? tr("common.installed") : state === "builtin" ? tr("playbooks.includedClaudeCode") : tr("common.notInstalled")}</span>}
        </div>
        <small>{pick(skill.why)}{note ? <> · <em>{note}</em></> : null}</small>
      </li>;
    })}</ul>
  </section>;
}

function Detail({ api, card, projects, projectId, onProject, onApply, onApplied, busy, error, onBack, skills, onOpenSkill }) {
  const stages = list(card.stages);
  const steps = list(card.preview?.steps).filter((step) => step.kind !== "access");
  const byStage = stages.length ? stages.map((stage) => ({ ...stage, steps: steps.filter((step) => step.stage === stage.id) })).filter((stage) => stage.steps.length) : [{ id: "all", title: card.title, steps }];
  const validations = card.moments ? card.moments.map((moment) => ({ id: moment.id, kind: "founder", title: moment.title })) : steps.filter((step) => step.gate === "approve" || step.kind === "manual" || step.kind === "founder");
  return <div className="pb-detail">
    <button type="button" className="ghost pb-back" onClick={onBack}><AppIcon name="chevron" size={14} />{tr("playbooks.catalog")}</button>
    <header className="pb-detail-hero">
      <Cover card={card} large />
      <div>
        <CardBadges card={card} />
        <h2>{pick(card.title)}</h2>
        <p>{pick(card.summary)}</p>
        <dl className="pb-facts">
          {card.duration && <div><dt>{tr("playbooks.duration")}</dt><dd>{pick(card.duration)}</dd></div>}
          <div><dt>{tr("playbooks.fromYou")}</dt><dd>{trCount(card.founderActions, "playbooks.action2", "playbooks.actions2")}{card.founderMinutes ? <small data-testid="pb-card-minutes"> · {tr("playbooks.minutes", card.founderMinutes)}</small> : null}</dd></div>
          <div><dt>{tr("common.steps")}</dt><dd>{card.steps}</dd></div>
          <div><dt>{tr("common.author")}</dt><dd>{card.author} · v{card.version} · {card.license}</dd></div>
        </dl>
        <ServiceMarks services={card.services} limit={8} />
      </div>
    </header>
    {card.form ? <AccountForm api={api} card={card} projects={projects} projectId={projectId} onProject={onProject} onApplied={onApplied} /> : <section className="pb-apply">
      <ProjectMenu projects={projects} projectId={projectId} onChange={onProject} />
      <button type="button" className="primary" disabled={!projectId || busy} onClick={onApply}>{busy ? tr("common.preparing") : tr("playbooks.applyProject")}</button>
      {error && <p className="pb-error" role="alert">{error}</p>}
      <small>{tr("playbooks.nothingReplacedProjectInventoryComes")}</small>
    </section>}
    <div className="pb-detail-grid">
      <section className={`pb-panel ${list(card.preview?.access).length ? "" : "wide"}`}>
        <h3>{tr("playbooks.goal")}</h3>
        <p>{pick(card.goal)}</p>
        <h3>{tr("playbooks.doneWhen")}</h3>
        <p>{pick(card.done)}</p>
        {list(card.warnings).map((warning, index) => <p key={index} className="pb-warning">{pick(warning)}</p>)}
      </section>
      {list(card.preview?.access).length > 0 && <section className="pb-panel">
        <h3>{tr("playbooks.accessSession")}</h3>
        <p className="pb-muted">{tr("playbooks.oneGuidedSessionLinkExact")}</p>
        <ul className="pb-plain">{list(card.preview?.access).map((item) => <li key={item.id}><ServiceMarks services={[item.service.toLowerCase()]} /><span>{pick(item.title) || item.service}{item.when ? <small> · {tr("playbooks.dependsAnswers")}</small> : null}</span></li>)}</ul>
      </section>}
      <section className="pb-panel wide">
        <h3>{tr("common.steps")}</h3>
        {byStage.map((stage) => <div key={stage.id} className="pb-preview-stage">
          <h4>{pick(stage.title)}</h4>
          <ul className="pb-plain">{stage.steps.map((step) => <li key={step.id}><span className={`pb-kind ${step.kind}`}>{step.kind === "auto" ? tr("common.agent") : tr("playbooks.youInformal")}</span><span>{pick(step.title)}{step.when ? <small> · {tr("playbooks.dependsAnswers")}</small> : null}</span></li>)}</ul>
        </div>)}
      </section>
      {validations.length > 0 && <section className="pb-panel">
        <h3>{tr("playbooks.whatApproveDo")}</h3>
        <ul className="pb-plain">{validations.map((step) => <li key={step.id}><span className={`pb-kind ${step.gate === "approve" ? "approve" : step.kind}`}>{step.gate === "approve" ? tr("playbooks.approval") : tr("playbooks.youInformal")}</span><span>{pick(step.title)}</span></li>)}</ul>
      </section>}
      <SkillsPanel card={card} skills={skills} projectId={projectId} onOpenSkill={onOpenSkill} />
      {list(card.stack).length > 0 && <section className="pb-panel">
        <h3>{tr("playbooks.recommendedStack")}</h3>
        <ul className="pb-plain pb-stack">{list(card.stack).map((item) => <li key={item.label}><b>{item.label}</b><span className="pb-muted">{pick(item.why)}</span></li>)}</ul>
      </section>}
      <RehearsalPanel api={api} card={card} projectId={projectId} />
    </div>
  </div>;
}

// startAt: the question to open on (a step's "Change my answer").
// unsaved: answers whose save is not confirmed yet, shown again on the last question, where they are sent.
function Quiz({ view, card, onSave, onSkip, busy, startAt = null, unsaved = null, error = "" }) {
  const questions = list(view.playbook.settings).filter(isQuestion);
  const [answers, setAnswers] = useState(() => ({ ...view.settings, ...unsaved }));
  const [index, setIndex] = useState(() => (unsaved && !startAt ? questions.length - 1 : Math.max(0, questions.findIndex((item) => item.id === startAt))));
  const book = card ? { steps: list(card.preview?.steps), access: list(card.preview?.access), settings: questions } : null;
  const before = book ? planCounts(book, {}) : null;
  const now = book ? planCounts(book, answers) : null;
  const question = questions[index];
  const isMulti = question.type === "multi";
  // Several boxes can be ticked: the next question waits for the button, not for the first click.
  const choose = (value) => {
    const next = { ...answers, [question.id]: value };
    setAnswers(next);
    if (!isMulti && index < questions.length - 1) setIndex(index + 1);
  };
  const isPicked = (value) => (isMulti ? list(answers[question.id]).includes(value) : answers[question.id] === value);
  const pickOption = (value) => choose(!isMulti ? value : isPicked(value) ? answers[question.id].filter((item) => item !== value) : [...list(answers[question.id]), value]);
  const isOpen = (item) => (item.type === "multi" ? !list(answers[item.id]).length : answers[item.id] === undefined);
  const last = index === questions.length - 1;
  return <section className="pb-quiz" aria-label={tr("playbooks.questions")}>
    <header>
      <span className="pb-muted">{tr("playbooks.question", index + 1, questions.length)}</span>
      {now && <span className="pb-quiz-count"><b>{trCount(now.founderActions, "playbooks.action3", "playbooks.actions3")}</b>{before.founderActions > now.founderActions && <s>{before.founderActions}</s>}<span className="pb-muted">· {trCount(now.steps, "playbooks.step", "playbooks.steps")}</span></span>}
    </header>
    <div className="pb-quiz-card">
      <h3>{pick(question.question)}</h3>
      {isMulti && <p className="pb-muted">{tr("playbooks.tickSeveral")}</p>}
      <div className={`pb-options ${isMulti ? "is-multi" : ""}`}>
        {list(question.options).map((option) => {
          const value = typeof option === "string" ? option : option.id;
          const recommended = [question.recommend].flat().includes(value);
          return <button key={value} type="button" className={`pb-option ${isPicked(value) ? "selected" : ""}`} aria-pressed={isPicked(value)} onClick={() => pickOption(value)}>
            <span className="pb-option-head">{isMulti && <span className="pb-tick">{isPicked(value) && <AppIcon name="check" size={12} />}</span>}<ServiceMarks services={option.services} />{recommended && <span className="pb-reco">{tr("common.recommended")}</span>}</span>
            <strong>{pick(option.label) || value}</strong>
            {pick(option.note) && <small>{pick(option.note)}</small>}
            {recommended && pick(question.why) && <small>{pick(question.why)}</small>}
          </button>;
        })}
      </div>
      <button type="button" className="ghost pb-pick-for-me" onClick={() => choose(question.recommend ?? question.default)}><AppIcon name="sparkle" size={14} />{tr("playbooks.iDontKnowChooseMe")}</button>
    </div>
    {error && <p className="pb-error" role="alert">{error}</p>}
    <footer>
      <button type="button" className="ghost" disabled={index === 0} onClick={() => setIndex(index - 1)}>{tr("playbooks.previous")}</button>
      {view.quizAt && <button type="button" className="ghost" onClick={onSkip}>{tr("common.cancel")}</button>}
      {last
        ? <button type="button" className="primary" disabled={busy || questions.some(isOpen)} onClick={() => onSave(answers)}>{busy ? tr("common.saving") : tr(questions.length === 1 ? "playbooks.confirmMyAnswer" : "playbooks.confirmMyAnswers")}</button>
        : <button type="button" className="primary" disabled={isOpen(question)} onClick={() => setIndex(index + 1)}>{tr("common.next")}</button>}
    </footer>
    {view.quizAt && <p className="pb-muted pb-quiz-note">{tr("playbooks.progressKeptStepComesBack")}</p>}
  </section>;
}

// Full control could drive this computer once something is done in Settings: that comes before connecting Chrome.
const fixesScreen = (view) => ["setup", "off", "silent"].includes(view.screenBlocked?.reason);

function browserNote(view) {
  if (view.browserUse === "isolated") return tr("playbooks.isolatedChosen");
  if (view.browserUse === "screen") return [tr("playbooks.screenReady"), view.screenWaits && tr("playbooks.screenWaits", view.screenWaits.name)].filter(Boolean).join(" ");
  if (view.browserUse === "chrome") return tr("playbooks.chromeReady");
  if (view.screenBlocked?.reason === "setup") return tr("playbooks.screenSetup");
  if (view.screenBlocked?.reason === "off") return tr("playbooks.screenOff");
  if (view.screenBlocked?.reason === "silent") return tr("playbooks.screenSilent", view.screenBlocked.message);
  if (!view.chromeSilent) return tr("playbooks.chromeMissing");
  const { name, seenAt } = view.chromeSilent;
  return seenAt ? tr("playbooks.chromeSilent", name, new Date(seenAt).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" })) : tr("playbooks.chromeNeverSeen", name);
}

// The browser of the run, decided and checked live by the server: full computer control first, a connected Chrome else,
// the isolated browser only when the founder picks it.
function BrowserPrereq({ item, view, onBrowser, busy }) {
  const use = view.browserUse;
  const choose = (browser, label, testid) => <button type="button" className="ghost" disabled={busy} onClick={() => onBrowser(browser)} data-testid={testid}>{label}</button>;
  return <li className={item.met ? "met" : ""} data-testid="playbook-prereq-chrome" data-ready={item.met ? "yes" : "no"} data-browser={use || "none"}>
    <span className="pb-check">{item.met ? <AppIcon name="check" size={14} /> : null}</span>
    <span className="pb-check-text"><strong>{pick(item.title)}</strong><small>{browserNote(view)}</small></span>
    <span className="pb-prereq-chrome">
      {!use && fixesScreen(view) && <>
        <button type="button" className="primary" onClick={openComputerSetup} data-testid="playbook-prereq-screen">{tr("computerSetup.title")}</button>
        <button type="button" className="ghost" onClick={openChromeSettings} data-testid="playbook-prereq-chrome-connect">{tr("accessCreate.useExtension")}</button>
      </>}
      {!use && !fixesScreen(view) && <>
        <a className="ghost pb-link" href={CHROME_EXTENSION_GUIDE_URL} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("chromeAgents.install")}</a>
        <button type="button" className="primary" onClick={openChromeSettings} data-testid="playbook-prereq-chrome-connect">{tr("playbooks.chromeConnect")}</button>
      </>}
      {use === "screen" && view.chromePaired && choose("chrome", tr("playbooks.useMyChrome"), "playbook-prereq-use-chrome")}
      {use === "chrome" && !view.screenBlocked && choose("auto", tr("playbooks.useFullControl"), "playbook-prereq-use-screen")}
      {use === "isolated" && choose("auto", tr("playbooks.useMyBrowser"), "playbook-prereq-use-own")}
      {!use && choose("chromium", tr("playbooks.useIsolatedBrowser"), "playbook-prereq-isolated")}
    </span>
  </li>;
}

function Prerequisites({ view, onConfirm, onStart, onBrowser, busy }) {
  const prereqs = list(view.prerequisites);
  const inVault = list(view.access).filter((item) => item.present);
  const missing = prereqs.filter((item) => !item.met);
  return <section className="pb-prereqs">
    <h3>{tr("playbooks.beforeStart")}</h3>
    <ul className="pb-checklist">
      {prereqs.map((item) => item.detect?.chrome ? <BrowserPrereq key={item.id} item={item} view={view} onBrowser={onBrowser} busy={busy} /> : <li key={item.id} className={item.met ? "met" : ""}>
        <span className="pb-check">{item.met ? <AppIcon name="check" size={14} /> : null}</span>
        <span className="pb-check-text"><strong>{pick(item.title)}</strong><small>{item.met ? tr("playbooks.alreadyPlace") : tr("playbooks.missing")}</small></span>
        {!item.met && item.url && <a className="ghost pb-link" href={item.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("common.open")}</a>}
        {!item.met && <button type="button" className="ghost" disabled={busy} onClick={() => onConfirm(item.id)}>{tr("playbooks.done")}</button>}
      </li>)}
      {inVault.map((item) => <li key={`vault-${item.id}`} className="met">
        <span className="pb-check"><AppIcon name="check" size={14} /></span>
        <span className="pb-check-text"><strong>{pick(item.title) || item.service}</strong><small>{tr("playbooks.alreadyVault")}</small></span>
      </li>)}
    </ul>
    <footer>
      <span className="pb-muted">{missing.some((item) => item.detect?.chrome) ? tr("playbooks.browserFirst") : missing.length ? trCount(missing.length, "playbooks.itemMissingCanStartAnyway", "playbooks.itemsMissingCanStartAnyway") : tr("common.everythingPlace")}</span>
      <button type="button" className="primary" onClick={onStart}>{tr("playbooks.startLaunch")}</button>
    </footer>
  </section>;
}

const toBase64 = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

// A checked key the playbook's plugin did not take. A refusal of the key itself is not repeated: Noyau just checked it.
function LinkRetry({ item, name, busy, onRetry }) {
  // Runs saved before the refusal carried a code hold the plugin's advice to make another key.
  const isKeyRefused = item.linkCode === "key" || /create a new (one|key)/i.test(item.linkError || "");
  return <div className="pb-result failed pb-relink" data-testid="playbook-access-linked">
    <p><strong>{tr("playbooks.keyNotLinked", name)}</strong> {isKeyRefused ? tr("playbooks.updateThenRetry", name) : item.linkError}</p>
    <Button busy={busy} onClick={onRetry} data-testid="playbook-access-relink">{tr("accessCreate.tryAgain")}</Button>
  </div>;
}

// Access session: values go from the form to the vault and the provider check, then the form is cleared. Nothing comes back.
function AccessSession({ api, project, view, focus, onRun, onUnlocked }) {
  const items = list(view.access);
  const firstOpen = Math.max(0, items.findIndex((item) => !isGiven(item)));
  const [index, setIndex] = useState(() => { const focused = items.findIndex((item) => item.id === focus); return focused >= 0 ? focused : firstOpen; });
  const [vault, setVault] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  // "agent" creates the key, "self" pastes one. Without a choice, the agent does it when the service allows it.
  const [ways, setWays] = useState({});
  const [noCreation, setNoCreation] = useState(false);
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
  const verified = items.filter(isGiven).length;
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
  // Empty values: the server checks what the vault holds, then offers it to the plugin again.
  const relink = async () => {
    setBusy(true); setResult(null);
    try {
      const reply = await api(`/api/projects/${encodeURIComponent(project.id)}/playbooks/${encodeURIComponent(view.id)}/access/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "X-Noyau-Vault": vaultSessions.get(project.id) || "" }, body: JSON.stringify({ values: {}, files: [] }) });
      if (!reply.result.ok) setResult(reply.result);
      onRun(reply.run);
    } catch (failure) {
      if (failure.status === 423) { vaultSessions.delete(project.id); setVault((current) => ({ ...current, unlocked: false })); }
      setResult({ ok: false, error: failure.message });
    } finally { setBusy(false); }
  };
  if (!items.length) return <section className="pb-panel"><p className="pb-muted">{tr("playbooks.noAccessGiveTheseAnswers")}</p></section>;
  if (!vault) return <section className="pb-panel pb-skeleton" aria-busy="true" />;
  if (!unlocked) return <section className="pb-access-lock">
    <p className="pb-muted">{item.pending ? tr("playbooks.keySavedUnlock") : tr("playbooks.tokensGoStraightIntoProject")}</p>
    <div className="vault-view"><LockScreen initialized={vault.initialized} projectName={project.name} call={(path, options) => vaultCall(path, options)} onOpen={(reply) => { vaultSessions.set(project.id, reply.token); setVault({ ...vault, initialized: true, unlocked: true }); onUnlocked?.(); }} /></div>
  </section>;
  const state = item.pending ? "pending" : item.present ? (item.ok === false ? "failed" : item.ok ? "ok" : "unchecked") : "missing";
  const canCreate = Boolean(item.create) && !noCreation && !item.pending;
  const way = canCreate ? ways[item.id] || (state === "ok" || state === "unchecked" ? "self" : "agent") : "self";
  // The key is in the vault and checked: the run says so.
  const created = (setup) => {
    if (setup?.status !== "connected") return;
    api(`/api/projects/${encodeURIComponent(project.id)}/playbooks/${encodeURIComponent(view.id)}`).then(onRun).catch(() => {});
  };
  return <section className="pb-access">
    <nav className="pb-access-steps" aria-label={tr("common.tokens")}>
      {items.map((entry, at) => <button key={entry.id} type="button" className={`${at === index ? "active" : ""} ${isGiven(entry) ? "ok" : entry.ok === false ? "failed" : ""}`} onClick={() => setIndex(at)}>
        <span className="pb-check">{isGiven(entry) ? <AppIcon name="check" size={12} /> : at + 1}</span><span>{entry.service}</span>
      </button>)}
      <small className="pb-muted">{tr("playbooks.checked", verified, items.length)}</small>
    </nav>
    <div className="pb-access-card">
      <header>
        <ServiceMarks services={[item.service.toLowerCase()]} />
        <div><h3>{pick(item.title) || item.service}</h3>{item.optional && <small className="pb-muted">{tr("playbooks.optional")}</small>}</div>
        {item.url && <a className="ghost pb-link" href={item.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("common.open2", item.service)}</a>}
      </header>
      {canCreate && <Segmented className="pb-access-way" label={tr("accessCreate.way")} value={way} onChange={(value) => setWays({ ...ways, [item.id]: value })} options={[{ value: "agent", label: tr("accessCreate.create") }, { value: "self", label: tr("accessCreate.paste") }]} />}
      {canCreate && way === "agent" && <AccessCreate key={item.id} api={api} project={project} serviceId={item.create.id} logins={item.logins} given={typeof item.linked === "boolean" && view.playbook.connects ? [view.playbook.connects.plugin] : []} origin={{ run: view.id, access: item.id }} onChange={(setup) => { if (setup) setWays((current) => ({ ...current, [item.id]: "agent" })); created(setup); }} onUnavailable={() => setNoCreation(true)} />}
      {item.pending && <p className="pb-result" data-testid="playbook-access-pending">{tr("playbooks.keySavedUnlock")}</p>}
      {way === "self" && !item.pending && <>{item.scopes.length > 0 && <div className="pb-scopes"><b>{tr("playbooks.exactPermissionsTick")}</b><ul>{item.scopes.map((scope) => <li key={pick(scope)}>{pick(scope)}</li>)}</ul></div>}
      <Tips text={item.tips} />
      <form ref={form} onSubmit={submit} autoComplete="off" className="pb-access-form">
        {item.fields.map((field) => <label key={field.name}>
          <span>{pick(field.label) || field.name}<code>{field.name}</code></span>
          {field.file ? <input type="file" name={field.name} /> : <input type="password" name={field.name} autoComplete="new-password" spellCheck={false} placeholder={item.present ? tr("playbooks.alreadyVaultLeaveEmptyKeep") : ""} />}
        </label>)}
        <div className="pb-access-actions">
          <span className={`pb-access-state ${state}`}>{state === "ok" ? tr("common.verified") : state === "failed" ? tr("playbooks.rejected2", item.service) : state === "unchecked" ? tr("playbooks.vaultNotCheckedYet") : tr("playbooks.notGivenYet")}</span>
          {index < items.length - 1 && <button type="button" className="ghost" onClick={() => setIndex(index + 1)}>{item.optional ? tr("playbooks.skip") : tr("common.next")}</button>}
          <button type="submit" className="primary" disabled={busy}>{busy ? tr("common.verifying") : item.present ? tr("common.check") : tr("playbooks.saveVerify")}</button>
        </div>
      </form></>}
      {way === "self" && state === "ok" && item.create && <KeyAlsoUse key={item.id} api={api} project={project} serviceId={item.create.id} given={typeof item.linked === "boolean" && view.playbook.connects ? [view.playbook.connects.plugin] : []} />}
      {view.playbook.connects && item.present && item.ok && item.create && item.linked && <p className="pb-result ok" data-testid="playbook-access-linked">{tr("playbooks.keyGivenTo", view.playbook.connects.name)}</p>}
      {view.playbook.connects && item.present && item.ok && item.create && item.linked === false && <LinkRetry item={item} name={view.playbook.connects.name} busy={busy} onRetry={relink} />}
      {result && <p className={`pb-result ${result.ok ? "ok" : "failed"}`} role="status">{result.ok ? tr("playbooks.accessChecked", result.label ? ` : ${result.label}` : "") : result.error || tr("playbooks.checkFailed")}</p>}
    </div>
  </section>;
}

function ManualSession({ view, onStep, onSkip, busy, reviewOf, onReview }) {
  const stageTitle = new Map(list(view.stages).map((stage) => [stage.id, pick(stage.title)]));
  const items = view.steps.filter((step) => step.kind !== "access" && !finished(step) && (step.owner === "founder" || (step.state === "waiting" && step.gate === "approve")));
  if (!items.length) return <section className="pb-panel"><p className="pb-muted">{tr("playbooks.nothingDoHandNow")}</p></section>;
  return <section className="pb-manual">
    <p className="pb-muted">{trCount(items.length, "playbooks.whatNoApiCanDo", "playbooks.whatNoApiCanDoOne")}</p>
    {items.map((step) => <article key={step.id} className={`pb-manual-item ${step.ready ? "" : "later"}`}>
      <header>
        <span className="pb-chip">{stageTitle.get(step.stage) || ""}</span>
        <strong>{pick(step.title)}</strong>
        {!step.ready && <small className="pb-muted">{tr("playbooks.after", list(step.needs).map((id) => pick(view.steps.find((item) => item.id === id)?.title) || id).join(", "))}</small>}
      </header>
      {pick(step.detail) && <p>{pick(step.detail)}</p>}
      <CopyText text={step.copy} />
      <Tips text={step.tips} />
      <footer>
        {step.url && <a className="ghost pb-link" href={step.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("common.open")}</a>}
        {step.skippable && <button type="button" className="ghost" disabled={busy} onClick={() => onSkip(step.id)} data-testid="playbook-step-skip">{tr("playbooks.dontWantStep")}</button>}
        {step.state === "waiting" && step.gate === "approve" && reviewOf?.(step.id)
          ? <button type="button" className="primary" onClick={() => onReview(reviewOf(step.id))}><AppIcon name="eye" size={14} />{tr("playbooks.reviewCheckAndApprove")}</button>
          : step.state === "waiting" && step.gate === "approve"
          ? <><button type="button" className="ghost" disabled={busy} onClick={() => onStep(step.id, "doing")}>{tr("playbooks.sendBack")}</button><button type="button" className="primary" disabled={busy} onClick={() => onStep(step.id, "done")}>{tr("common.approve")}</button></>
          : <button type="button" className="primary" disabled={busy} onClick={() => onStep(step.id, "done")}>{tr("playbooks.done")}</button>}
      </footer>
    </article>)}
  </section>;
}

function StepRow({ step, view, stageAnswer = null, onStep, onSkip, onAnswers, onGate, onAccess, onUnlock, busy, reviewOf, onReview, browserAskOf, pausedOf, onAnswer, onUndoAnswer }) {
  const questions = list(view.questions).filter((question) => question.stepId === step.id);
  const browserAsk = browserAskOf?.(step.id) || null;
  const isPaused = Boolean(pausedOf?.(step.id));
  const isLocked = isWaiting(view, step);
  const who = step.kind === "access" || step.owner === "founder" ? tr("playbooks.youInformal") : step.gate === "approve" ? tr("playbooks.agentThen") : tr("common.agent");
  const waitingMe = step.state === "waiting" && step.gate === "approve";
  const answer = Object.keys(step.when || {})[0] || null;
  return <li className={`pb-step ${step.state} ${step.ready ? "" : "blocked"}${browserAsk ? " is-asking" : ""}${isPaused ? " is-paused" : ""}`} data-step={step.id}>
    <span className={`pb-state ${step.state}`} title={STATE_LABEL[step.state]}>{step.state === "done" ? <AppIcon name="check" size={12} /> : null}</span>
    <div className="pb-step-body">
      <div className="pb-step-line">
        <strong>{pick(step.title)}</strong>
        <span className={`pb-who ${step.owner === "founder" || step.kind === "access" ? "mine" : ""}`}>{step.state === "skipped" ? STATE_LABEL.skipped : who}</span>
      </div>
      {pick(step.detail) && <p>{pick(step.detail)}</p>}
      {isLocked && <p className="pb-step-locked" data-testid="playbook-step-locked"><AppIcon name="lock" size={14} /><span>{tr("playbooks.keySavedUnlock")}</span></p>}
      {!step.ready && !finished(step) && <small className="pb-muted">{tr("playbooks.after", list(step.needs).map((id) => pick(view.steps.find((item) => item.id === id)?.title) || id).join(", "))}</small>}
      {step.note && <small className="pb-note">{step.note}</small>}
      {step.state === "failed" && step.hint && <small className="pb-note" data-testid="playbook-step-hint">{step.hint}</small>}
      {isPaused && <small className="pb-step-paused" data-testid="playbook-step-paused"><AppIcon name="pause" size={12} /><span>{tr("playbooks.pausedYouHaveControl")}</span></small>}
      {browserAsk && <small className="pb-step-ask" data-testid="playbook-step-ask"><AppIcon name="globe" size={12} /><span>{tr("playbooks.waitingYouReason", browserAsk.reason)}</span></small>}
      {onAnswer && questions.map((question) => <QuestionCard key={question.id} question={question} view={view} onAnswer={onAnswer} onUndo={onUndoAnswer} busy={busy} compact />)}
      <Tips text={step.tips} />
    </div>
    <div className="pb-step-actions">
      {step.kind === "auto" && !finished(step) && <select aria-label={tr("playbooks.checkpoint")} value={step.gate} disabled={busy} onChange={(event) => onGate(step.id, event.target.value)}>
        {Object.entries(GATE_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>}
      {step.kind === "access" && !finished(step) && (isLocked
        ? <button type="button" className="primary" onClick={onUnlock} data-testid="playbook-step-unlock">{tr("playbooks.unlockVault")}</button>
        : <button type="button" className="ghost" onClick={() => onAccess(step.access)}>{tr("playbooks.giveAccess")}</button>)}
      {waitingMe && (reviewOf?.(step.id)
        ? <button type="button" className="primary" onClick={() => onReview(reviewOf(step.id))}><AppIcon name="eye" size={14} />{tr("playbooks.reviewCheckAndApprove")}</button>
        : <button type="button" className="primary" disabled={busy} onClick={() => onStep(step.id, "done")}>{tr("common.approve")}</button>)}
      {!waitingMe && step.kind !== "access" && step.owner === "founder" && !finished(step) && <button type="button" className="ghost" disabled={busy || !step.ready} onClick={() => onStep(step.id, "done")}>{tr("playbooks.done")}</button>}
      {step.skippable && !finished(step) && <button type="button" className="ghost" disabled={busy} onClick={() => onSkip(step.id)} data-testid="playbook-step-skip">{tr("playbooks.dontWantStep")}</button>}
      {step.state === "skipped" && <button type="button" className="ghost" disabled={busy} onClick={() => onStep(step.id, "todo")} data-testid="playbook-step-undo"><AppIcon name="refresh" size={14} />{tr("playbooks.undoSkip")}</button>}
      {answer && answer !== stageAnswer && onAnswers && <button type="button" className="ghost pb-link" onClick={() => onAnswers(answer)} data-testid="playbook-step-answer">{tr("playbooks.changeAnswer")}</button>}
    </div>
  </li>;
}

// without: steps shown elsewhere on the screen.
function PlanList({ view, without = null, ...actions }) {
  const stages = list(view.stages);
  const groups = stages.map((stage) => {
    const steps = view.steps.filter((step) => (step.stage || stages[0]?.id) === stage.id || stage.id === "all").filter((step) => !without?.has(step.id));
    // One answer behind every step of a stage: its button sits once at the heading, a step on another answer keeps its own.
    const answers = new Set(steps.map((step) => Object.keys(step.when || {})[0] || null));
    return { ...stage, steps, ...(without ? { done: steps.filter(finished).length, total: steps.length } : {}), answer: steps.length > 1 && answers.size === 1 ? [...answers][0] : null };
  }).filter((stage) => !without || stage.steps.length);
  return <div className="pb-plan">
    {groups.map((stage) => <section key={stage.id} className={`pb-plan-stage ${stage.id === view.currentStage ? "current" : ""}`}>
      <div className="pb-plan-stage-head">
        <h3>{pick(stage.title)}<small>{stage.done}/{stage.total}</small></h3>
        {stage.answer && actions.onAnswers && <button type="button" className="ghost pb-link" onClick={() => actions.onAnswers(stage.answer)} data-testid="playbook-stage-answer">{tr("playbooks.changeAnswer")}</button>}
      </div>
      <ul>{stage.steps.map((step) => <StepRow key={step.id} step={step} view={view} stageAnswer={stage.answer} {...actions} />)}</ul>
    </section>)}
    {view.hidden > 0 && <p className="pb-muted pb-hidden">{trCount(view.hidden, "playbooks.stepRemovedAnswers", "playbooks.stepsRemovedAnswers")}</p>}
  </div>;
}

function RemoveDialog({ view, onCancel, onConfirm, busy }) {
  const [keep, setKeep] = useState(true);
  const present = list(view.access).filter((item) => item.present);
  const [revoke, setRevoke] = useState(() => new Set());
  return <Modal className="pb-dialog" bodyClassName="pb-dialog-body" size="sm" tone="danger" phone="sheet" title={tr("playbooks.remove", pick(view.playbook.title))}
    onClose={onCancel} dismissible={!busy}
    actions={[
      { key: "cancel", label: tr("common.cancel"), onClick: onCancel, disabled: busy },
      { key: "remove", label: tr("common.remove"), variant: "danger", busy, disabled: busy, onClick: () => onConfirm({ keep, revoke: [...revoke] }) },
    ]}>
    <label className="pb-radio"><input type="radio" checked={keep} onChange={() => setKeep(true)} /><span><b>{tr("playbooks.keepWhatWasCreated")}</b><small>{tr("playbooks.playbooksAutomationsPausedAgentsStay")}</small></span></label>
    <label className="pb-radio"><input type="radio" checked={!keep} onChange={() => setKeep(false)} /><span><b>{tr("playbooks.deleteEverything")}</b><small>{tr("playbooks.agentsAutomationsCreatedPlaybookStopped")}</small></span></label>
    {present.length > 0 && <div className="pb-revoke">
      <b>{tr("playbooks.tokensRemoveVault")}</b>
      {present.map((item) => <label key={item.id} className="pb-radio">
        <input type="checkbox" checked={revoke.has(item.id)} onChange={() => setRevoke((current) => { const next = new Set(current); next.has(item.id) ? next.delete(item.id) : next.add(item.id); return next; })} />
        <span><b>{pick(item.title) || item.service}</b>{item.revokeUrl && <a href={item.revokeUrl} target="_blank" rel="noreferrer">{tr("playbooks.alsoRevoke", item.service)}</a>}</span>
      </label>)}
    </div>}
  </Modal>;
}

const ackKey = (runId) => `noyau:playbook-started:${runId}`;
const readAck = (runId) => { try { return localStorage.getItem(ackKey(runId)) === "1"; } catch { return false; } };

// notice: what the founder just did, shown on arrival (a review decided from this run).
function RunScreen({ api, project, runId, card, initial, focus, focusBrowser = false, notice: arrival = null, onBack, onChanged, reviewOf, onReview }) {
  const [view, setView] = useState(initial || null);
  const [notice, setNotice] = useState(arrival);
  const [nudging, setNudging] = useState(false);
  const [quizStart, setQuizStart] = useState(null);
  const [tab, setTab] = useState(null);
  const [accessFocus, setAccessFocus] = useState(null);
  const [commentCount, setCommentCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => cache.unsavedAnswers.get(runId)?.error || "");
  const [removing, setRemoving] = useState(false);
  const base = `/api/projects/${encodeURIComponent(project.id)}/playbooks/${encodeURIComponent(runId)}`;
  const accept = useCallback((next) => { setView(next); onChanged?.(next); }, [onChanged]);
  const [browserTick, setBrowserTick] = useState(0);
  const sawPrereqs = useRef(false);
  const browsers = useRunBrowsers({ api, base, enabled: Boolean(view?.launchedAt) || focusBrowser, refresh: browserTick });
  const waitingAgent = browsers.map((agent) => ({ agent, phase: agentPhase(agent) })).find((item) => item.phase.id === "waiting");
  // An agent's open question is the founder's turn too, after a browser that waits on them.
  const openQuestion = list(view?.questions).find((question) => !question.answer);
  const waiting = waitingAgent ? { todo: waitingAgent.phase.todo, sessionId: waitingAgent.agent.sessionId, allowSite: waitingAgent.phase.allowSite || null }
    : openQuestion ? { todo: openQuestion.question, questionId: openQuestion.id } : null;
  const allowFromBanner = (item) => api(`/api/sessions/${encodeURIComponent(item.sessionId)}/browser/allow`, { method: "POST", body: JSON.stringify({ site: item.allowSite }) }).then(() => setBrowserTick((tick) => tick + 1)).catch((failure) => setError(failure.message));
  // Every run agent stopped: "the agent handles it" would be false.
  const idleAgent = browsers.length && browsers.every((agent) => ["idle", "error"].includes(agentPhase(agent).id)) ? browsers[0] : null;
  // "Check again": a spinner, then what changed and when.
  const [check, setCheck] = useState(null);
  const browserAskOf = (stepId) => browsers.find((agent) => agent.ask?.stepId === stepId)?.ask || null;
  const pausedOf = (stepId) => browsers.some((agent) => agent.takenOver && agent.pausedStepId === stepId);
  // The browser prerequisite is live: read the run again while it waits, so Launch unlocks once a browser can be used.
  const waitsBrowser = Boolean(view && !view.launchedAt && list(view.prerequisites).some((item) => item.detect?.chrome && !item.met));
  const watchesBrowser = waitsBrowser || Boolean(view?.screenWaits);
  useEffect(() => {
    if (!watchesBrowser) return undefined;
    const timer = setInterval(() => { if (!document.hidden) api(base).then(setView).catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [api, base, watchesBrowser]);
  // An ask answered or a new one: the agent moves its steps around it, so the plan is read again.
  const askKey = browsers.map((agent) => agent.ask?.id || "").join(",");
  const lastAskKey = useRef(askKey);
  useEffect(() => {
    if (askKey === lastAskKey.current) return;
    lastAskKey.current = askKey;
    api(base).then(setView).catch(() => {});
  }, [api, base, askKey]);
  useEffect(() => { api(base).then(accept).catch((failure) => setError(failure.message)); }, [api, base]); // eslint-disable-line react-hooks/exhaustive-deps
  // Agents ask questions and move steps while the run is open: it is read again while visible.
  const live = Boolean(view?.launchedAt && view.status === "active");
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => { if (!document.hidden) api(base).then(setView).catch(() => {}); }, RUN_POLL_MS);
    return () => clearInterval(timer);
  }, [api, base, live]);
  const act = async (work) => {
    setBusy(true); setError("");
    try { const next = await work(); if (next?.id) accept(next); return next; } catch (failure) { setError(failure.message); return null; } finally { setBusy(false); }
  };
  const patch = (body) => act(() => api(base, { method: "PATCH", body: JSON.stringify(body) }));
  const stepTitle = (stepId) => pick(view?.steps.find((item) => item.id === stepId)?.title) || stepId;
  const onStep = async (stepId, state) => {
    const next = await act(() => api(`${base}/steps/${encodeURIComponent(stepId)}`, { method: "POST", body: JSON.stringify({ state }) }));
    if (next) setNotice({ tone: "ok", text: tr(state === "skipped" ? "playbooks.stepSkippedNotice" : state === "todo" ? "playbooks.stepBackNotice" : "playbooks.stepSavedNotice", stepTitle(stepId)) });
    return next;
  };
  const onSkip = (stepId) => onStep(stepId, "skipped");
  const onMomentDone = async (momentId, answer) => {
    const title = pick(view.moments.find((moment) => moment.id === momentId)?.title);
    const next = await act(() => api(`${base}/moments/${encodeURIComponent(momentId)}/done`, { method: "POST", body: JSON.stringify({ answer }) }));
    if (next) setNotice({ tone: "ok", text: tr("playbooks.stepSavedNotice", title) });
  };
  const [isWorkOpen, setIsWorkOpen] = useState(null);
  const questionPath = (id) => `${base}/questions/${encodeURIComponent(id)}/answer`;
  const onAnswer = async (id, body) => {
    const next = await act(() => api(questionPath(id), { method: "POST", body: JSON.stringify(body) }));
    if (next) setNotice({ tone: "ok", text: tr("playbooks.questionSentNotice") });
    return next;
  };
  const onUndoAnswer = async (id) => {
    const next = await act(() => api(questionPath(id), { method: "DELETE" }));
    if (next) setNotice({ tone: "ok", text: tr("playbooks.questionTakenBackNotice") });
    return next;
  };
  // The founder may open another tab, or leave the run, before the server answers: their tab stays, and a refused save keeps the answers.
  const onSaveAnswers = async (settings) => {
    const unsaved = { settings, error: "" };
    cache.unsavedAnswers.set(runId, unsaved);
    const next = await act(() => api(base, { method: "PATCH", body: JSON.stringify({ settings }) }).catch((failure) => { unsaved.error = failure.message; throw failure; }));
    if (!next) return;
    cache.unsavedAnswers.delete(runId);
    setQuizStart(null);
    setTab((current) => (current === "quiz" ? null : current));
    if (view.launchedAt) setNotice({ tone: "ok", text: tr("playbooks.answersSavedNotice") });
  };
  const onAnswers = (settingId) => { setQuizStart(settingId); setTab("quiz"); };
  // "Resume agent": the idle agent gets a message asking it to do the next step.
  const nudge = async (agent) => {
    setNudging(true); setError(""); setNotice(null);
    try {
      const reply = await api(`${base}/nudge`, { method: "POST" });
      if (reply?.run?.id) accept(reply.run);
      setNotice({ tone: "ok", text: tr("playbooks.agentNudged", pick(agent?.title) || agent?.name || tr("common.agent")) });
      setBrowserTick((tick) => tick + 1);
    } catch (failure) { setNotice({ tone: "failed", text: failure.message }); } finally { setNudging(false); }
  };
  const onGate = (stepId, gate) => patch({ gates: { [stepId]: gate } });
  const openAccess = (id) => { setAccessFocus(id); setTab("access"); };
  const [unlocking, setUnlocking] = useState(false);
  // After an unlock here: read at once what the vault now holds.
  const reread = useCallback(() => api(`${base}/inventory`, { method: "POST" }).then((next) => { if (next?.id) accept(next); }).catch(() => {}), [api, base, accept]);
  // A key waiting on the vault: it may be unlocked from another page.
  const hasWaiting = list(view?.access).some((item) => item.pending);
  useEffect(() => {
    if (!hasWaiting) return undefined;
    const timer = setInterval(() => { if (!document.hidden) api(base).then(setView).catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [api, base, hasWaiting]);
  useEffect(() => {
    if (!focus || !view) return;
    const step = view.steps.find((item) => item.id === focus);
    if (step?.kind === "access") openAccess(step.access);
    else if (view.access.some((item) => item.id === focus)) openAccess(focus);
    else if (list(view.questions).some((item) => item.id === focus)) setTab("plan");
    else if (focus === "comments") setTab("comments");
    else if (!view.moments) setTab("manual");
  }, [focus, Boolean(view)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view) return <div className="pb-run">{error ? <p className="pb-error" role="alert">{error}</p> : <div className="pb-panel pb-skeleton" aria-busy="true" />}</div>;
  const quizCount = list(view.playbook.settings).filter(isQuestion).length;
  const hasComments = view.playbook.panel === "comments";
  const missingPrereqs = list(view.prerequisites).some((item) => !item.met);
  // Shown once, the prerequisites stay put while one turns green (Chrome connecting): the founder moves on with Start.
  // A run that needs a browser shows them even when all is met: which browser is used, and what Start grants, are said there.
  const showPrereqs = missingPrereqs || sawPrereqs.current || list(view.prerequisites).some((item) => item.detect?.chrome);
  const screen = tab || (view.moments ? (missingPrereqs && !view.launchedAt ? "prereqs" : "plan") : quizCount && !view.quizAt ? "quiz" : showPrereqs && !view.launchedAt && !readAck(view.id) ? "prereqs" : hasComments ? "comments" : "plan");
  if (screen === "prereqs") sawPrereqs.current = true;
  // Refused answers: the reason shows beside the button that sends them, as the top of the page may be out of sight.
  const isQuizError = Boolean(error) && screen === "quiz" && cache.unsavedAnswers.get(runId)?.error === error;
  const accessMissing = list(view.access).filter((item) => !item.optional && !isGiven(item));
  const noFolder = Boolean(view.folder && !view.folder.path);
  const manualLeft = view.steps.filter((step) => step.kind !== "access" && !finished(step) && (step.owner === "founder" || (step.state === "waiting" && step.gate === "approve"))).length;
  const goStep = (stepId) => {
    const step = view.steps.find((item) => item.id === stepId);
    if (step?.kind === "access") openAccess(step.access); else setTab(hasComments && step?.owner === "founder" ? "comments" : "manual");
  };
  // Each tab carries a badge with what still waits on the founder there.
  const approvals = view.steps.filter((step) => !["done", "skipped"].includes(step.state) && step.kind !== "access" && step.owner !== "founder" && step.state === "waiting" && step.gate === "approve").length;
  const questionsLeft = list(view.questions).filter((question) => !question.answer).length;
  const tabs = [
    ...(hasComments ? [["comments", tr("comments.tab"), commentCount]] : []),
    ["plan", tr("common.steps"), approvals + questionsLeft],
    ["access", tr("common.access"), accessMissing.length],
    ...(view.moments ? [] : [["manual", tr("playbooks.manualSession"), manualLeft]]),
    ...(list(view.prerequisites).length ? [["prereqs", tr("playbooks.prerequisites"), missingPrereqs ? list(view.prerequisites).filter((item) => !item.met).length : 0]] : []),
    ...(quizCount ? [["quiz", tr(quizCount === 1 ? "playbooks.answerTab" : "playbooks.answersTab"), view.quizAt || view.moments ? 0 : quizCount]] : []),
  ];
  // Steps the moments already show; what an answer added for the person (a service they chose) stays visible above the fold.
  const elsewhere = view.moments ? new Set([...view.moments.map((moment) => moment.step), ...view.steps.filter((step) => step.later).map((step) => step.id)]) : null;
  const chosenWork = elsewhere ? view.steps.filter((step) => !elsewhere.has(step.id) && step.kind !== "access" && step.ready && !finished(step) && (step.owner === "founder" || (step.state === "waiting" && step.gate === "approve"))) : [];
  const work = <>
    <nav className="pb-tabs" role="tablist">
      {tabs.map(([id, label, count]) => <button key={id} type="button" role="tab" aria-selected={screen === id} className={screen === id ? "active" : ""} onClick={() => setTab(id)}>{label}{count > 0 && <b className="pb-tab-badge" aria-label={tr("playbooks.toDoCount", count)}>{count}</b>}</button>)}
    </nav>
    {screen === "comments" && <CommentsPanel api={api} projectId={project.id} projectName={project.name} runStatus={view.status} onCount={setCommentCount} />}
    {screen === "quiz" && <Quiz key={`${view.quizAt || "first"}:${quizStart || ""}`} view={view} card={card} busy={busy} startAt={quizStart} unsaved={cache.unsavedAnswers.get(runId)?.settings} error={isQuizError ? error : ""} onSkip={() => { cache.unsavedAnswers.delete(runId); setQuizStart(null); setTab("plan"); }} onSave={onSaveAnswers} />}
    {screen === "prereqs" && <Prerequisites view={view} busy={busy} onBrowser={(browser) => patch({ browser })} onConfirm={(id) => patch({ prerequisites: { [id]: true } })} onStart={() => { try { localStorage.setItem(ackKey(view.id), "1"); } catch {} setTab(accessMissing.length ? "access" : "plan"); }} />}
    {screen === "access" && <AccessSession api={api} project={project} view={view} focus={accessFocus} onRun={accept} onUnlocked={reread} />}
    {screen === "manual" && <ManualSession view={view} busy={busy} onStep={onStep} onSkip={onSkip} reviewOf={reviewOf} onReview={onReview} />}
    {screen === "plan" && <PlanList view={view} without={elsewhere} busy={busy} onStep={onStep} onSkip={onSkip} onAnswers={quizCount ? onAnswers : null} onGate={onGate} onAccess={openAccess} onUnlock={() => setUnlocking(true)} reviewOf={reviewOf} onReview={onReview} browserAskOf={browserAskOf} pausedOf={pausedOf} onAnswer={onAnswer} onUndoAnswer={onUndoAnswer} />}
  </>;
  return <div className="pb-run">
    <button type="button" className="ghost pb-back" onClick={onBack}><AppIcon name="chevron" size={14} />{tr("common.playbooks")}</button>
    {(view.agentDown || view.stuck) && view.checkpoint && <p className="pb-result failed" role="status" data-testid="playbook-stuck">{tr(view.agentDown ? "playbooks.agentDown" : "playbooks.stuckAt", pick(view.steps.find((step) => step.id === view.checkpoint.stepId)?.title))}</p>}
    <header className="pb-run-head">
      <div>
        <h2>{pick(view.playbook.title)}</h2>
        <p className="pb-muted">{project.name}{view.status === "paused" ? ` · ${tr("common.paused")}` : view.status === "done" ? ` · ${tr("common.done")}` : ""}</p>
      </div>
      <div className="pb-run-actions">
        {view.status === "active" && !view.launchedAt && <button type="button" className="primary" disabled={busy || accessMissing.length > 0 || waitsBrowser || noFolder} title={noFolder ? tr("playbooks.folderFirst") : waitsBrowser ? tr("playbooks.browserFirst") : accessMissing.length ? tr("playbooks.finishAccessSessionFirst") : ""} data-testid="playbook-launch" onClick={() => act(() => api(`${base}/launch`, { method: "POST", body: JSON.stringify({ founderLanguage: LANGUAGE }) }).then((reply) => reply.run || reply))}>{tr("playbooks.startAgents")}</button>}
        <button type="button" className="ghost" disabled={busy} aria-busy={check?.busy || false} data-testid="playbook-recheck" onClick={async () => {
          const before = foundCount(view);
          setCheck({ busy: true });
          const next = await act(() => api(`${base}/inventory`, { method: "POST" }));
          const found = next?.id ? foundCount(next) - before : null;
          setCheck(found === null ? null : { found, at: Date.now() });
        }}>{check?.busy ? <i className="pb-spin" aria-hidden="true" /> : <AppIcon name="refresh" size={14} />}{tr("common.checkAgain")}</button>
        {check && !check.busy && <small className="pb-recheck" role="status" data-testid="playbook-recheck-result">
          {check.found > 0 ? trCount(check.found, "playbooks.recheckFoundOne", "playbooks.recheckFoundMany") : tr("playbooks.recheckNothingNew")} · {new Date(check.at).toLocaleTimeString(LANGUAGE, { hour: "2-digit", minute: "2-digit" })}
        </small>}
        {(view.status !== "done" || hasComments) && <button type="button" className="ghost" disabled={busy} onClick={() => patch({ status: view.status === "paused" ? "active" : "paused" })}><AppIcon name={view.status === "paused" ? "play" : "pause"} size={14} />{view.status === "paused" ? tr("common.resume") : tr("common.pause")}</button>}
        <button type="button" className="ghost" onClick={() => setRemoving(true)}><AppIcon name="trash" size={14} />{tr("common.remove")}</button>
      </div>
    </header>
    {view.status === "active" && !view.launchedAt && list(view.playbook.agents).length > 0 && <QuotaForecast api={api} agents={list(view.playbook.agents).length} />}
    {error && !isQuizError && <p className="pb-error" role="alert">{error}</p>}
    {notice && <p className={`pb-result pb-run-notice ${notice.tone}`} role="status" data-testid="playbook-run-notice"><span>{notice.text}</span><button type="button" className="ghost" aria-label={tr("common.close")} onClick={() => setNotice(null)}><AppIcon name="close" size={14} /></button></p>}
    {noFolder && view.status === "active" && <ProjectFolderPrompt api={api} projectId={project.id} proposals={view.folder.proposals} onSaved={() => api(`${base}/inventory`, { method: "POST" }).then(accept)} />}
    <RunQuestions view={view} onAnswer={onAnswer} onUndo={onUndoAnswer} busy={busy} />
    {view.moments && <Moments api={api} base={base} view={view} busy={busy} askOf={browserAskOf} onDone={onMomentDone} onStep={onStep} onSkip={onSkip} onGoToAsk={() => document.querySelector(`[data-session="${CSS.escape(waiting?.sessionId || "")}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" })} />}
    {chosenWork.length > 0 && <ManualSession view={{ ...view, steps: chosenWork }} busy={busy} onStep={onStep} onSkip={onSkip} reviewOf={reviewOf} onReview={onReview} />}
    <RunBrowsers api={api} project={project} agents={browsers} focusBrowser={focusBrowser} onChanged={() => setBrowserTick((tick) => tick + 1)} onNudge={view.status === "active" ? nudge : null} nudging={nudging} />
    {!view.moments && <StageBar view={view} onGo={goStep} waiting={waiting} idleAgent={idleAgent} onAllow={allowFromBanner} />}
    <ReadyAccounts view={view} busy={busy} onAdd={(entry) => patch({ settings: { [entry.setting]: [...list(view.settings[entry.setting]), entry.id] } })} />
    {view.moments ? <AgentWork view={view} isOpen={isWorkOpen ?? Boolean(tab || screen === "prereqs")} onToggle={() => setIsWorkOpen(!(isWorkOpen ?? Boolean(tab || screen === "prereqs")))}>{work}</AgentWork> : work}
    {unlocking && <VaultUnlock api={api} project={project} onClose={() => setUnlocking(false)} onUnlocked={() => { setUnlocking(false); reread(); }} />}
    {removing && <RemoveDialog view={view} busy={busy} onCancel={() => setRemoving(false)} onConfirm={async (choice) => {
      const done = await act(() => api(base, { method: "DELETE", headers: { "X-Noyau-Vault": vaultSessions.get(project.id) || "" }, body: JSON.stringify(choice) }));
      if (done) { setRemoving(false); onChanged?.(null); onBack(); }
    }} />}
  </div>;
}

const TODO_ICON = { access: "lock", manual: "task", founder: "task", approve: "check", review: "eye", question: "bell", comments: "chat" };

function FounderTodo({ items, onOpen }) {
  if (!items.length) return null;
  return <section className="pb-todo" aria-label={tr("playbooks.do")}>
    <h3>{tr("playbooks.do")}<small>{items.length}</small></h3>
    <ul>{items.slice(0, 6).map((item) => <li key={`${item.runId}-${item.kind}-${item.id}`}>
      <button type="button" disabled={!item.runId && item.kind !== "review"} onClick={() => onOpen(item)}>
        <span className="pb-todo-icon"><AppIcon name={TODO_ICON[item.kind] || "task"} size={14} /></span>
        <span className="pb-todo-text"><strong>{pick(item.title)}</strong><small>{pick(item.playbook)}{item.blocking ? ` · ${trCount(item.blocking, "playbooks.blocksStep", "playbooks.blocksSteps")}` : ""}{item.ready === false ? ` · ${tr("playbooks.later")}` : ""}</small></span>
      </button>
    </li>)}</ul>
  </section>;
}

function RunCard({ run, onOpen }) {
  const stage = list(run.stages).find((item) => item.id === run.currentStage);
  return <button type="button" className="pb-runcard" onClick={onOpen}>
    <span className="pb-runcard-top"><strong>{pick(run.playbook.title)}</strong><span className="pb-muted">{run.status === "paused" ? tr("common.paused") : run.status === "done" ? tr("common.done") : stage ? pick(stage.title) : ""}</span></span>
    <span className="pb-stagebar-track"><span style={{ width: `${run.progress.percent}%` }} /></span>
    <span className="pb-muted">{run.progress.percent}% · {run.founder.left ? trCount(run.founder.left, "playbooks.action3", "playbooks.actions3") : tr("playbooks.nothingDo")}</span>
  </button>;
}

// focus = { id } opens a playbook's page; { runId, projectId, browser } opens a run, its browser first (an ask's notification).
const focusScreen = (focus) => (focus?.runId ? { name: "run", runId: focus.runId, focusBrowser: Boolean(focus.browser) } : focus?.id ? { name: "detail", id: focus.id } : null);

export default function PlaybooksView({ api, projects = [], initialProjectId = null, focus = null }) {
  const [projectId, setProjectIdState] = useState(() => focus?.projectId || initialProjectId || rememberedProject(projects) || projects[0]?.id || null);
  const chosen = useRef(Boolean(focus?.projectId || initialProjectId || rememberedProject(projects)));
  const setProjectId = useCallback((id) => {
    chosen.current = true;
    try { if (id) localStorage.setItem(PROJECT_STORE, id); } catch { /* private mode: not remembered */ }
    setProjectIdState(id);
  }, []);
  const [catalog, setCatalog] = useState(cache.catalog);
  const [runs, setRuns] = useState(() => cache.runs.get(projectId) || null);
  const [todo, setTodo] = useState(() => cache.todo.get(projectId) || []);
  const [category, setCategory] = useState("all");
  const [marks, setMarks] = useState(() => cache.marks.get(projectId) || {});
  const [suggested, setSuggested] = useState(() => cache.suggested.get(projectId) || []);
  const [query, setQuery] = useState("");
  const searchInput = useRef(null);
  // null until the founder folds or unfolds it: a search that only finds marked cards then opens the section.
  const [showMarked, setShowMarked] = useState(null);
  const [screen, setScreen] = useState(() => { const resume = cache.resume; cache.resume = null; if (focus) seenFocus.add(focus); return resume || focusScreen(focus) || { name: "catalog" }; });
  const [skills, setSkills] = useState(cache.skills);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [isProjectRefused, setIsProjectRefused] = useState(false);
  const project = projects.find((item) => item.id === projectId) || null;
  useEffect(() => { if (initialProjectId) setProjectId(initialProjectId); }, [initialProjectId]);
  useEffect(() => {
    if (!focus || seenFocus.has(focus) || !focusScreen(focus)) return;
    seenFocus.add(focus);
    if (focus.projectId) setProjectId(focus.projectId);
    setScreen(focusScreen(focus));
  }, [focus]);
  // When opened with preferRun (e.g. from Social's Comments tab), jump straight into the project's active/paused run once loaded.
  const promotedFocus = useRef(null);
  useEffect(() => {
    if (!focus?.preferRun || !focus.id || promotedFocus.current === focus || !Array.isArray(runs)) return;
    if (focus.projectId && projectId !== focus.projectId) return;
    const match = runs.find((run) => run.playbookId === focus.id && (run.status === "active" || run.status === "paused"))
      || runs.find((run) => run.playbookId === focus.id);
    if (!match) return;
    promotedFocus.current = focus;
    setScreen({ name: "run", runId: match.id, initial: match, focus: match.playbook?.panel === "comments" ? "comments" : undefined });
  }, [focus, projectId, runs]);
  // Projects can arrive after the view mounts: pick the remembered one, else the first one.
  useEffect(() => { if (!projectId && projects[0]?.id) setProjectIdState(rememberedProject(projects) || projects[0].id); }, [projectId, projects]);
  // Nothing chosen yet: open on the project that has a run in progress rather than an empty one.
  const projectIds = projects.map((item) => item.id).join(",");
  useEffect(() => {
    if (chosen.current || !projectIds) return undefined;
    let live = true;
    Promise.all(projectIds.split(",").map((id) => api(`/api/projects/${encodeURIComponent(id)}/playbooks`).then((reply) => ({ id, runs: list(reply.runs).filter((run) => run.status === "active" || run.status === "paused") }), () => ({ id, runs: [] }))))
      .then((replies) => {
        if (!live || chosen.current) return;
        const busiest = replies.filter((reply) => reply.runs.length).sort((a, b) => Math.max(...b.runs.map((run) => run.updatedAt || 0)) - Math.max(...a.runs.map((run) => run.updatedAt || 0)))[0];
        if (busiest) setProjectIdState(busiest.id);
      });
    return () => { live = false; };
  }, [api, projectIds]);
  useEffect(() => { api("/api/playbooks").then((reply) => { cache.catalog = reply.playbooks || []; setCatalog(cache.catalog); }).catch((failure) => setError(failure.message)); }, [api]);
  // Only the detail page needs installed skills; a profile without access simply shows no state.
  useEffect(() => {
    if (screen.name !== "detail") return;
    api("/api/skills").then((reply) => { cache.skills = reply; setSkills(reply); }).catch(() => {});
  }, [api, screen.name]);
  const refresh = useCallback(async () => {
    if (!projectId) return;
    const base = `/api/projects/${encodeURIComponent(projectId)}`;
    const [runsReply, todoReply, marksReply] = await Promise.all([api(`${base}/playbooks`), api(`${base}/todo-founder`), api(`${base}/playbooks/marks`).catch(() => ({ marks: cache.marks.get(projectId) || {}, suggested: cache.suggested.get(projectId) }))]);
    const active = list(runsReply.runs).filter((run) => run.status !== "removed");
    cache.runs.set(projectId, active); cache.todo.set(projectId, list(todoReply.items)); cache.marks.set(projectId, marksReply.marks || {}); cache.suggested.set(projectId, list(marksReply.suggested));
    setRuns(active); setTodo(list(todoReply.items)); setMarks(marksReply.marks || {}); setSuggested(list(marksReply.suggested));
  }, [api, projectId]);
  useEffect(() => { setRuns(cache.runs.get(projectId) || null); setTodo(cache.todo.get(projectId) || []); setMarks(cache.marks.get(projectId) || {}); setSuggested(cache.suggested.get(projectId) || []); setIsProjectRefused(false); refresh().catch(() => setIsProjectRefused(true)); }, [projectId, refresh]);
  const mark = async (card, value) => {
    const previous = marks;
    const next = { ...marks };
    if (value) next[card.id] = value; else delete next[card.id];
    setMarks(next); cache.marks.set(projectId, next);
    try {
      const reply = await api(`/api/projects/${encodeURIComponent(projectId)}/playbooks/marks/${encodeURIComponent(card.id)}`, { method: "PUT", body: JSON.stringify({ mark: value }) });
      setMarks(reply.marks || next); cache.marks.set(projectId, reply.marks || next);
    } catch (failure) { setMarks(previous); cache.marks.set(projectId, previous); setError(failure.message); }
  };
  // "/" focuses the search, as in Notes and Settings; Ctrl+K stays the global search.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || !searchInput.current) return;
      if (event.target?.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".ny-modal-layer, .palette-backdrop")) return;
      event.preventDefault();
      searchInput.current.focus();
      searchInput.current.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const index = useMemo(() => indexPlaybooks(list(catalog), pick, (id) => CATEGORY[id]), [catalog]);
  const found = useMemo(() => searchPlaybooks(index, { query, category }), [index, query, category]);
  const isSearching = Boolean(query.trim());
  // What this project is ready for comes first; the rest keeps the catalog's order.
  const unmarked = found.filter((card) => !marks[card.id]);
  const cards = [...unmarked.filter((card) => suggested.includes(card.id)), ...unmarked.filter((card) => !suggested.includes(card.id))];
  const markedCards = found.filter((card) => marks[card.id]);
  const isMarkedOpen = showMarked ?? (isSearching && !cards.length);
  const categories = useMemo(() => [...new Set(list(catalog).map((card) => card.category))], [catalog]);
  const cardOf = (id) => list(catalog).find((card) => card.id === id) || null;
  // Opens the new run unless the founder left the playbook's page while it was being created.
  const openCreatedRun = (run) => setScreen((current) => (current === screen ? { name: "run", runId: run.id, initial: run } : current));
  const apply = async (card) => {
    setBusy(true); setError("");
    try {
      const reply = await api(`/api/projects/${encodeURIComponent(projectId)}/playbooks`, { method: "POST", body: JSON.stringify({ playbookId: card.id }) });
      await refresh().catch(() => {});
      openCreatedRun(reply.run);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };

  if (screen.name === "detail") {
    const card = cardOf(screen.id);
    if (card) return <div className="pb-view"><Detail api={api} card={card} projects={projects} onApplied={async (reply) => { await refresh().catch(() => {}); openCreatedRun(reply.run); }} projectId={projectId} onProject={setProjectId} busy={busy} error={error} onApply={() => apply(card)} skills={skills} onOpenSkill={(ref) => { cache.resume = { name: "detail", id: card.id }; openSkill(ref); }} onBack={() => { setError(""); setScreen({ name: "catalog" }); }} /></div>;
  }
  const reviewsWaiting = todo.filter((item) => item.kind === "review");
  const openRun = (runId, initial, focus) => setScreen({ name: "run", runId, initial, focus });
  if (screen.name === "reviews" && project) {
    // Opened from a run: once decided, the founder is back in that run with the outcome.
    const onDecided = screen.back ? (item) => setScreen({ ...screen.back, notice: { tone: "ok", text: tr(item.status === "approved" ? "playbooks.reviewApprovedNotice" : "playbooks.reviewDeclinedNotice", item.title) } }) : null;
    return <div className="pb-view"><ReviewQueue key={project.id} api={api} project={project} focus={screen.focus} onChanged={() => refresh().catch(() => {})} onDecided={onDecided} onBack={() => setScreen(screen.back || { name: "catalog" })} /></div>;
  }
  if (screen.name === "run" && project) {
    const reviewOf = (stepId) => reviewsWaiting.find((item) => item.runId === screen.runId && item.stepId === stepId)?.id || null;
    return <div className="pb-view"><RunScreen key={screen.runId} api={api} project={project} runId={screen.runId} initial={screen.initial} focus={screen.focus} focusBrowser={Boolean(screen.focusBrowser)} card={cardOf(screen.initial?.playbookId || list(runs).find((run) => run.id === screen.runId)?.playbookId)} notice={screen.notice || null} onChanged={() => refresh().catch(() => {})} onBack={() => setScreen({ name: "catalog" })}
      reviewOf={reviewOf} onReview={(id) => setScreen({ name: "reviews", focus: id, back: { name: "run", runId: screen.runId, initial: list(runs).find((run) => run.id === screen.runId) } })} /></div>;
  }
  // A link to a run, before the project list arrives: the catalogue would show for a moment and take the clicks meant for the run.
  if (screen.name === "run" && !projects.length && !isProjectRefused) return <div className="pb-view"><div className="pb-run"><div className="pb-panel pb-skeleton" aria-busy="true" /></div></div>;
  return <div className="pb-view">
    {projects.length > 0 && <PageActions><div className="pb-head-actions">
      {project && <Button className="pb-rv-open" icon={<AppIcon name="eye" size={14} />} iconEnd={reviewsWaiting.length > 0 ? <span className="pb-count">{reviewsWaiting.length}</span> : null} onClick={() => setScreen({ name: "reviews" })}>{tr("common.review")}</Button>}
      <ProjectMenu projects={projects} projectId={projectId} onChange={setProjectId} />
    </div></PageActions>}
    {error && <p className="pb-error" role="alert">{error}</p>}
    {(list(runs).length > 0 || todo.length > 0) && <div className="pb-home-top">
      {list(runs).length > 0 && <section className="pb-running" aria-label={tr("playbooks.runningProject")}>
        <h3>{tr("playbooks.runningProject")}</h3>
        <div className="pb-runcards">{runs.map((run) => <RunCard key={run.id} run={run} onOpen={() => setScreen({ name: "run", runId: run.id, initial: run })} />)}</div>
      </section>}
      <FounderTodo items={todo} onOpen={(item) => (item.kind === "review" ? setScreen({ name: "reviews", focus: item.id }) : openRun(item.runId, list(runs).find((run) => run.id === item.runId), item.id))} />
    </div>}
    <div className="pb-browse">
      <SearchField inputRef={searchInput} value={query} onChange={setQuery} label={tr("playbooks.searchCatalog")} />
      <nav className="pb-filters" aria-label={tr("playbooks.categories")}>
        <button type="button" className={category === "all" ? "active" : ""} onClick={() => setCategory("all")}>{tr("common.allEverything")}</button>
        {categories.map((id) => <button key={id} type="button" className={category === id ? "active" : ""} onClick={() => setCategory(id)}>{CATEGORY[id]}</button>)}
      </nav>
    </div>
    <span className="ny-sr-only" role="status">{isSearching && catalog ? trCount(found.length, "playbooks.searchCount", "playbooks.searchCounts") : ""}</span>
    {catalog === null ? <div className="pb-grid">{[0, 1, 2].map((index) => <div key={index} className="pb-card pb-skeleton" aria-busy="true" />)}</div>
      : isSearching && !found.length ? <EmptyState className="pb-empty" icon={<AppIcon name="search" size={20} />}
        title={category === "all" ? tr("playbooks.searchEmpty", query.trim()) : tr("playbooks.searchEmptyCategory", query.trim(), CATEGORY[category])}
        action={<Button onClick={() => { setQuery(""); searchInput.current?.focus(); }}>{tr("common.clearSearch")}</Button>} />
      : cards.length > 0 && <div className="pb-grid">{cards.map((card) => <Card key={card.id} card={card} isSuggested={suggested.includes(card.id)} onOpen={() => setScreen({ name: "detail", id: card.id })} onMark={project ? (value) => mark(card, value) : null} />)}</div>}
    {markedCards.length > 0 && <section className="pb-marked" data-testid="pb-marked">
      <button type="button" className="ghost pb-marked-toggle" aria-expanded={isMarkedOpen} onClick={() => setShowMarked(!isMarkedOpen)}>
        <AppIcon name={isMarkedOpen ? "chevron-up" : "chevron-down"} size={14} />{tr("playbooks.markedCards", markedCards.length)}
      </button>
      {isMarkedOpen && <div className="pb-grid">{markedCards.map((card) => <Card key={card.id} card={card} mark={marks[card.id]} onOpen={() => setScreen({ name: "detail", id: card.id })} onMark={project ? (value) => mark(card, value) : null} />)}</div>}
    </section>}
  </div>;
}
