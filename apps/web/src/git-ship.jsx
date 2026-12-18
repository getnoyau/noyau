// SPDX-License-Identifier: AGPL-3.0-only
// Commit + push + PR in one click: drafted message (local AI or heuristic), editable before sending.
import React, { useEffect, useState } from "react";
import { tr, trKey } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";

const SOURCE = { ai: trKey("misc.draftedLocalAi"), heuristic: trKey("misc.suggestedFiles"), none: "" };

export function ShipDialog({ api, base, state, onClose, onDone }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const provider = state?.remoteProvider && !state.remoteProvider.restricted ? state.remoteProvider : null;
  const mr = provider?.kind === "gitlab";
  const canPr = Boolean(state?.github?.authenticated && !state.onBase && !state.branchPr && (provider || /github\.com/.test(state.remote || "")));
  const hasRemote = Boolean(state?.remote);

  useEffect(() => {
    let alive = true;
    api(`${base}/draft`, { method: "POST", body: "{}" }).then((value) => {
      if (!alive) return;
      setDraft(value);
      setForm({ subject: value.commit.subject || "", body: value.commit.body || "", push: hasRemote, pr: canPr, prTitle: value.pr.title || value.commit.subject || "", prBody: value.pr.body || "", draft: false, watch: true, stripCredits: true });
    }).catch((failure) => { if (alive) setError(failure.message); });
    return () => { alive = false; };
  }, [api, base, canPr, hasRemote]);

  const dirty = state?.dirty > 0;
  const nothing = !dirty && !(form?.push && state?.ahead > 0) && !form?.pr;
  const label = !form ? tr("common.send") : [dirty && tr("git.commit"), form.push && tr("git.push3"), form.pr && (mr ? tr("git.openMr") : tr("git.openPr"))].filter(Boolean).join(", ").replace(/^./, (letter) => letter.toUpperCase());
  const submit = async () => {
    setBusy(true); setError("");
    try {
      const value = await api(`${base}/ship`, { method: "POST", body: JSON.stringify({ subject: form.subject, body: form.body, push: form.push, stripCredits: form.stripCredits, watch: form.watch, ...(form.pr ? { pr: { title: form.prTitle, body: form.prBody, draft: form.draft, base: state.base } } : {}) }) });
      setResult(value);
      onDone?.(value);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  const canSubmit = Boolean(form) && !busy && !nothing && !(dirty && !form.subject.trim()) && !(form.pr && !form.prTitle.trim());
  const actions = result ? [{ key: "close", label: tr("common.close"), variant: "primary", onClick: onClose }]
    : form ? [
      { key: "cancel", label: tr("common.cancel"), onClick: onClose, disabled: busy },
      { key: "ship", label: busy ? tr("git.workingShort") : label, variant: "primary", busy, disabled: !canSubmit, onClick: () => void submit() },
    ]
    : error ? [{ key: "close", label: tr("common.close"), onClick: onClose }] : [];

  return (
    <Modal onClose={onClose} dismissible={!busy} size="md" phone="full" className="git-dialog" titleId="git-ship-title" title={tr("git.commitPublish")}
      description={<><span className="git-mono">{state.branch}</span>{!state.onBase && state.base && <> → <span className="git-mono">{state.base}</span></>}{dirty ? ` · ${(state.dirty === 1 ? tr("git.1ChangedFile") : tr("git.filesChanged", state.dirty))}` : ` · ${tr("git.nothingCommit")}`}{state.ahead > 0 && ` · ${(state.ahead === 1 ? tr("git.1UnpushedCommit") : tr("common.unpushedCommits", state.ahead))}`}</>}
      footStart={form && !result ? <small className="git-dialog-hint">{tr("git.ctrlEnter")}</small> : null}
      actions={actions}>
      <div className="git-dialog-content" onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && canSubmit && !result && form.subject.trim()) { event.preventDefault(); void submit(); } }}>
        {!form && !error && <p className="git-note">{tr("git.draftingMessage")}</p>}
        {result ? (
          <div className="git-ship-result" role="status">
            {result.commit && <p className="git-ok">{tr("git.commitCreated", result.commit.commit)}</p>}
            {result.push && <p className="git-ok">{tr("git.branchPushed")}</p>}
            {result.pr && <p className="git-ok">{mr ? (result.pr.created === false ? tr("git.mrAlreadyOpen") : tr("git.mrOpened")) : result.pr.created === false ? tr("git.prAlreadyOpen") : tr("git.prOpened")} <a href={result.pr.url} target="_blank" rel="noreferrer">{result.pr.url}</a></p>}
          </div>
        ) : form && (
          <>
            {dirty && <>
              <label className="git-field"><span>{tr("git.commitMessage")}{draft?.commit?.source && SOURCE[draft.commit.source] && <small>{tr(SOURCE[draft.commit.source])}{draft.commit.convention?.conventional ? ` · ${tr("git.repositoryStyleTypeScopeSubject")}` : ""}</small>}</span>
                <input autoFocus value={form.subject} maxLength={200} onChange={(event) => set({ subject: event.target.value })} className={form.subject.length > 72 ? "long" : ""}/>
                {form.subject.length > 72 && <small className="git-warn-text">{tr("git.longSubjectCharacters72Fewer", form.subject.length)}</small>}
              </label>
              <label className="git-field"><span>{tr("git.detailsOptional")}</span><textarea rows={4} value={form.body} onChange={(event) => set({ body: event.target.value })}/></label>
            </>}
            <div className="git-options">
              <label className="git-check-label"><input type="checkbox" checked={form.push} disabled={!hasRemote || form.pr} onChange={(event) => set({ push: event.target.checked })}/>{hasRemote ? tr("git.push2", state.upstream || `origin/${state.branch}`) : tr("git.noRemote")}</label>
              {canPr && <label className="git-check-label"><input type="checkbox" checked={form.pr} onChange={(event) => set({ pr: event.target.checked, push: event.target.checked || form.push })}/>{mr ? tr("git.openMrInto", state.base) : tr("git.openPrInto", state.base)}</label>}
              {state.branchPr && <span className="git-note">{mr ? tr("git.mrAlreadyOpenBranchPushing", state.branchPr.number) : tr("git.prAlreadyOpenBranchPushing", state.branchPr.number)}</span>}
              <label className="git-check-label" title={tr("git.removesCoAuthoredGeneratedLines")}><input type="checkbox" checked={form.stripCredits} onChange={(event) => set({ stripCredits: event.target.checked })}/>{tr("git.withoutAgentCredit")}</label>
            </div>
            {form.pr && <div className="git-pr-fields">
              <label className="git-field"><span>{mr ? tr("git.mrTitle") : tr("git.prTitle")}</span><input value={form.prTitle} maxLength={256} onChange={(event) => set({ prTitle: event.target.value })}/></label>
              <label className="git-field"><span>{tr("common.description")}</span><textarea rows={5} value={form.prBody} onChange={(event) => set({ prBody: event.target.value })}/></label>
              <div className="git-options">
                <label className="git-check-label"><input type="checkbox" checked={form.draft} onChange={(event) => set({ draft: event.target.checked })}/>{tr("common.draft")}</label>
                <label className="git-check-label" title={tr("git.noyauWakesAgentIfCi")}><input type="checkbox" checked={form.watch} onChange={(event) => set({ watch: event.target.checked })}/>{tr("git.watchPrWakeAgent")}</label>
              </div>
            </div>}
            {error && <p className="git-error" role="alert">{error}</p>}
          </>
        )}
        {!form && error && <p className="git-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
