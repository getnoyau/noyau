// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr } from "./i18n.js";
import { LockScreen, vaultSessions } from "./vault-view.jsx";
import { AvatarPicker } from "./playbook-avatar-picker.jsx";
import { BioWriter, LANGUAGE_LABEL } from "./playbook-bio-writer.jsx";
import { fitText, handleCandidates, NETWORKS, validateAccountForm, vaultName } from "../../../packages/shared/social-account.js";

// Field labels and hints come from the shared form (English, also used by the server); the interface shows them translated.
const fieldText = (field, part) => { const key = `playbooks.field.${field.id}.${part}`; const text = tr(key); return text && text !== key ? text : field[part] || ""; };
const ACCOUNT_LABEL = { new: "playbooks.accountNew", existing: "playbooks.accountExisting" };
const TONE_LABEL = { friendly: "playbooks.toneFriendly", professional: "playbooks.toneProfessional", playful: "playbooks.tonePlayful", bold: "playbooks.toneBold" };

function Field({ field, value, error, onChange, wide = false, readOnly = false }) {
  const id = `pb-account-${field.id}`;
  const common = { id, name: field.id, value: value ?? "", onChange: (event) => onChange(field.id, event.target.value), "aria-invalid": Boolean(error), "aria-describedby": `${id}-help` };
  let control;
  if (field.type === "textarea") control = <textarea {...common} rows={3} maxLength={field.max} readOnly={readOnly} />;
  else if (field.type === "choice") control = <select {...common}>{field.options.map((option) => <option key={option} value={option}>{field.id === "language" ? LANGUAGE_LABEL[option] || option : tr(TONE_LABEL[option] || ACCOUNT_LABEL[option] || option)}</option>)}</select>;
  else control = <input {...common} type={field.type === "secret" ? "password" : field.type === "email" ? "email" : field.type === "url" ? "url" : "text"} maxLength={field.max}
    autoComplete={field.type === "secret" ? "new-password" : field.type === "email" ? "email" : "off"} spellCheck={field.type === "textarea"} placeholder={field.type === "secret" ? tr("playbooks.leaveEmptyToGenerate") : field.type === "url" ? "https://" : ""} />;
  return <label className={`pb-account-field ${field.type === "textarea" || wide ? "wide" : ""}`} htmlFor={id}>
    <span>{fieldText(field, "label")}{field.required ? <b aria-hidden="true">*</b> : <small>{tr("playbooks.optional")}</small>}</span>
    {control}
    <small id={`${id}-help`} className={error ? "pb-field-error" : "pb-muted"}>{error || fieldText(field, "help")}</small>
  </label>;
}

// The before-launch form of a brand account playbook: prefilled from the project, checked here and again on the server.
export default function AccountForm({ api, card, projects, projectId, onProject, onApplied }) {
  const form = card.form;
  const network = NETWORKS[form.network];
  const [values, setValues] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [vault, setVault] = useState(null);
  const [from, setFrom] = useState(null);
  const [checks, setChecks] = useState({});
  // The language the bio is in, as far as the form knows, and the text a rewrite replaced.
  const [bioLanguage, setBioLanguage] = useState("");
  const [previousBio, setPreviousBio] = useState(null);
  const [isWritingBio, setIsWritingBio] = useState(false);
  // The project's own logo, as the form opened: the picker offers to come back to it.
  const [initialAvatar, setInitialAvatar] = useState("");
  const [isNoyauLogo, setIsNoyauLogo] = useState(false);
  const vaultBase = projectId ? `/api/projects/${encodeURIComponent(projectId)}/vault` : "";
  const vaultCall = useCallback((path, options = {}) => {
    const token = vaultSessions.get(projectId);
    return api(vaultBase + path, { ...options, headers: { ...(options.headers || {}), ...(token ? { "X-Noyau-Vault": token } : {}) } });
  }, [api, vaultBase, projectId]);
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    setValues(null); setErrors({}); setError(""); setVault(null); setPreviousBio(null); setIsWritingBio(false);
    api(`/api/projects/${encodeURIComponent(projectId)}/playbooks/form/${encodeURIComponent(card.id)}?lang=${encodeURIComponent(LANGUAGE)}`)
      .then((reply) => { if (live) { setValues({ ...reply.values, password: "" }); setBioLanguage(reply.values?.language || "en"); setFrom(reply.from || null); setInitialAvatar(reply.proposal?.avatar || reply.values?.avatar || ""); setIsNoyauLogo(Boolean(reply.proposal?.isNoyauLogo)); } })
      .catch((failure) => { if (live) { setValues({}); setError(failure.message); } });
    return () => { live = false; };
  }, [api, card.id, projectId]);
  const change = (id, value) => { setValues((current) => ({ ...current, [id]: value, ...(id === "account" && value === "existing" ? { password: "" } : {}) })); setErrors((current) => ({ ...current, [id]: undefined })); };
  const preview = useMemo(() => values ? {
    handles: handleCandidates(form.network, values).slice(0, 4),
    bio: fitText(values.bio, network.bioMax),
    entry: vaultName(form.network, values.brand),
  } : null, [values, form.network, network.bioMax]);
  const written = (bio, language) => {
    setPreviousBio({ bio: values.bio || "", language: bioLanguage });
    setBioLanguage(language);
    change("bio", bio);
  };
  const restore = () => {
    setPreviousBio({ bio: values.bio || "", language: bioLanguage });
    setBioLanguage(previousBio.language);
    change("bio", previousBio.bio);
  };
  // Availability of the first candidates, checked a moment after typing stops.
  const brand = values?.brand || "";
  const wishes = values?.handles || "";
  useEffect(() => {
    if (!projectId || values === null) return;
    let live = true;
    const timer = setTimeout(() => {
      api(`/api/projects/${encodeURIComponent(projectId)}/playbooks/form/${encodeURIComponent(card.id)}/handles?brand=${encodeURIComponent(brand)}&handles=${encodeURIComponent(wishes)}`)
        .then((reply) => { if (live) setChecks(Object.fromEntries((reply.handles || []).map((item) => [item.handle, item.status]))); })
        .catch(() => {});
    }, 600);
    return () => { live = false; clearTimeout(timer); };
  }, [api, card.id, projectId, brand, wishes, values === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const isExisting = values?.account === "existing";
  // An account already there keeps its password: none is asked or made.
  const gridFields = form.fields.filter((field) => field.type !== "textarea" && field.type !== "asset" && !(isExisting && field.id === "password"));
  const needsVault = Boolean(values?.password) && !(vault?.unlocked && vaultSessions.get(projectId));
  const submit = async (event) => {
    event.preventDefault();
    const checked = validateAccountForm(values || {});
    setErrors(checked.errors);
    if (!checked.ok) return;
    if (values.password && !vaultSessions.get(projectId)) {
      setVault(await vaultCall("/status").catch(() => ({ initialized: false, unlocked: false })));
      return;
    }
    setBusy(true); setError("");
    try {
      const reply = await api(`/api/projects/${encodeURIComponent(projectId)}/playbooks`, { method: "POST", headers: { "X-Noyau-Vault": vaultSessions.get(projectId) || "" }, body: JSON.stringify({ playbookId: card.id, inputs: values }) });
      setValues((current) => ({ ...current, password: "" }));
      onApplied(reply);
    } catch (failure) {
      if (failure.status === 423) { vaultSessions.delete(projectId); setVault({ initialized: true, unlocked: false }); }
      if (failure.body?.fields) setErrors(failure.body.fields);
      setError(failure.message);
    } finally { setBusy(false); }
  };
  return <form className="pb-account" onSubmit={submit} noValidate aria-label={tr("playbooks.beforeLaunch")}>
    <header>
      <h3>{tr("playbooks.beforeLaunch")}</h3>
      <p className="pb-muted">{tr("playbooks.accountFormIntro", network.label)}</p>
      {from && <p className="pb-account-from"><AppIcon name="refresh" size={12} />{tr("playbooks.reusedAnswers")}</p>}
    </header>
    <label className="pb-account-field" htmlFor="pb-account-project">
      <span>{tr("common.project")}</span>
      <select id="pb-account-project" value={projectId || ""} onChange={(event) => onProject(event.target.value || null)}>
        {!projectId && <option value="">{tr("playbooks.chooseProject")}</option>}
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
    </label>
    {!values ? <div className="pb-account-grid pb-skeleton" aria-busy="true" /> : <>
      <div className="pb-account-grid">
        {/* Two columns: an odd last field takes the whole row rather than sit alone. */}
        {gridFields.map((field, index) => <Field key={field.id} field={field} value={values[field.id]} error={errors[field.id]} onChange={change} wide={gridFields.length % 2 === 1 && index === gridFields.length - 1} />)}
      </div>
      {form.fields.filter((field) => field.type === "asset" && field.role !== "banner").map((field) => <AvatarPicker key={field.id} api={api} projectId={projectId} playbookId={card.id} network={form.network} values={values} translate={bioLanguage !== values.language} field={field} initial={initialAvatar} isNoyauLogo={isNoyauLogo} error={errors[field.id]} onChange={change} />)}
      {form.fields.filter((field) => field.type === "textarea").map((field) => <React.Fragment key={field.id}>
        <Field field={field} value={values[field.id]} error={errors[field.id]} onChange={change} readOnly={field.id === "bio" && isWritingBio} />
        {field.id === "bio" && projectId && <BioWriter key={projectId} api={api} projectId={projectId} playbookId={card.id} values={values} stale={bioLanguage !== values.language} previous={previousBio ? previousBio.bio : null} isWriting={isWritingBio} onWriting={setIsWritingBio} onWritten={written} onRestore={restore} />}
      </React.Fragment>)}
      {preview && <dl className="pb-account-preview">
        <div><dt>{tr("playbooks.handlesTried")}</dt><dd className="pb-account-handles">{preview.handles.length ? preview.handles.map((handle) => <span key={handle} className={`pb-handle ${checks[handle] || ""}`} title={checks[handle] === "free" ? tr("playbooks.handleFree") : checks[handle] === "taken" ? tr("playbooks.handleTaken") : tr("playbooks.handleCheckedAtSignUp")}>@{handle}{checks[handle] === "free" ? <AppIcon name="check" size={11} /> : null}</span>) : tr("playbooks.noValidHandle")}</dd></div>
        <div><dt>{tr("playbooks.bioOnNetwork", network.label)}</dt><dd>{preview.bio ? `${preview.bio.length}/${network.bioMax}` : `0/${network.bioMax}`}</dd></div>
        <div><dt>{tr("playbooks.loginInVault")}</dt><dd>{isExisting ? tr("playbooks.passwordElsewhere") : <><code>{preview.entry}</code> · {values.password ? tr("playbooks.yourPassword") : tr("playbooks.generatedPassword")}</>}</dd></div>
      </dl>}
      {needsVault && vault && <div className="pb-access-lock">
        <p className="pb-muted">{tr("playbooks.unlockVaultForPassword")}</p>
        <div className="vault-view"><LockScreen initialized={vault.initialized} projectName={projects.find((project) => project.id === projectId)?.name} call={(path, options) => vaultCall(path, options)} onOpen={(reply) => { vaultSessions.set(projectId, reply.token); setVault({ ...vault, initialized: true, unlocked: true }); }} /></div>
      </div>}
      {error && <p className="pb-error" role="alert">{error}</p>}
      <footer>
        <small className="pb-muted"><AppIcon name="lock" size={12} />{tr("playbooks.youDoCaptchaCodes")}</small>
        <button type="submit" className="primary" disabled={!projectId || busy}>{busy ? tr("common.preparing") : tr("playbooks.applyProject")}</button>
      </footer>
    </>}
  </form>;
}
