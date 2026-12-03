// SPDX-License-Identifier: AGPL-3.0-only
import "./session-modals.css";
import { useState, useRef, useEffect } from "react";
import { validPermissionMode, permissionModeOf } from "../../shared/permission-modes.js";
import { emptyAutonomyForm, autonomyPayload, AutonomyFields, RestrictionFields, autonomyFormFrom, saveAgentControls } from "../mission-form.jsx";
import { useEngineRegistry, yoloFlagFor, COMMAND_ASSISTANTS, MoreEnginesChoice, CustomCommandFields } from "../engine-providers.jsx";
import { launchThreads, threadLaunchPlans } from "../threads/launch-threads.js";
import { tr, trCount } from "../i18n.js";
import { showThreadToast } from "../threads/thread-actions.js";
import { Modal, useDirty } from "../ui/modal.jsx";
import { EngineTile } from "../engine-mark.jsx";
import { PermissionModeField } from "../permission-modes.jsx";
import { noyauConfirm, noyauAlert } from "../dialog-host.jsx";
import { AgentIcon, api, assistantMeta, engineCardStatus, engineOffered } from "../main.jsx";

const LAUNCHABLE_ASSISTANTS = ["codex", "claude", "antigravity", "shell"];

const SCRATCH_PROJECT = "__scratch__";

export function NewSessionModal({ projects, sessions, assistants, quotas = null, initialProjectId = null, scratch = false, onClose, onCreated }) {
  const [assistant, setAssistant] = useState(() => ["codex", "claude", "antigravity"].find((id) => engineOffered(assistants, id)) || "shell");
  const [compareWith, setCompareWith] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const projectDefaultMode = (id) => validPermissionMode(projects.find((project) => project.id === id)?.defaultPermissionMode) || "full";
  const [permissionMode, setPermissionMode] = useState(() => projectDefaultMode(initialProjectId));
  const yolo = permissionMode === "full";
  const [projectLogo, setProjectLogo] = useState(true);
  const [projectId, setProjectId] = useState(initialProjectId || (scratch ? SCRATCH_PROJECT : ""));
  const [cwd, setCwd] = useState("");
  const [favorite, setFavorite] = useState(false);
  const [autonomy, setAutonomy] = useState(() => emptyAutonomyForm());
  const [restrictions, setRestrictions] = useState(null);
  const canBeAutonomous = assistant === "claude" || assistant === "codex";
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [registry, reloadRegistry] = useEngineRegistry(api);
  const [customCommand, setCustomCommand] = useState({ command: "", args: "" });
  const yoloFlag = yoloFlagFor(assistant, registry, assistantMeta[assistant]?.label);

  // Ctrl+Alt+Entrée : lance en arrière-plan et garde la fenêtre ouverte, mêmes réglages, pour enchaîner un autre fil.
  async function submit(event, { background = false } = {}) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const engines = [assistant, ...compareWith.filter((id) => id !== assistant)];
      const scratchThread = projectId === SCRATCH_PROJECT;
      const base = {
        assistant,
        name,
        description: description.trim() || undefined,
        cwd: cwd.trim() || undefined,
        permissionMode: yoloFlag || permissionMode !== "full" ? permissionMode : "supervised",
        ...(COMMAND_ASSISTANTS.includes(assistant) ? { customCommand } : {}),
        projectLogo,
        projectId: scratchThread ? null : projectId || null,
        ...(scratchThread ? { scratch: true } : {}),
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        favorite,
        ...(autonomy.enabled && canBeAutonomous && engines.length === 1 ? { autonomy: autonomyPayload(autonomy, assistant, restrictions) } : {}),
        ...(restrictions ? { restrictions } : {}),
      };
      const { created, errors } = await launchThreads(api, threadLaunchPlans(base, engines, (id) => assistantMeta[id]?.label || id));
      if (!created.length) throw new Error(errors[0]?.message || tr("Lancement impossible."));
      if (errors.length) showThreadToast(trCount(created.length, "{0} lancé, échec : {1}", "{0} lancés, échec : {1}", errors.map((item) => `${assistantMeta[item.assistant]?.label || item.assistant} (${item.message})`).join(", ")), "error");
      if (background) {
        showThreadToast(created.length > 1 ? tr("{0} fils lancés en arrière-plan", created.length) : tr("« {0} » lancé en arrière-plan", created[0].name));
        setPrompt("");
        setName("");
        setDescription("");
        setLoading(false);
        onCreated(created[0], { background: true });
      } else onCreated(created[0], { all: created });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="new-agent-modal ny-create-modal" title={tr("Nouvel agent")}
      dirty={!loading && [prompt, name, description, cwd, customCommand.command].some((value) => String(value || "").trim())}
      footer={loading && <div className="ny-launch-progress" role="progressbar" aria-label={tr("Création de l'agent en cours")}><i /></div>}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "bg", label: tr("Lancer en arrière-plan"), disabled: loading, title: tr("Ctrl+Alt+Entrée"), onClick: (event) => submit(event, { background: true }) },
        { key: "go", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("Lancement…") : compareWith.length ? tr("Lancer {0} fils", compareWith.length + 1) : tr("Lancer") },
      ]}>
            <span className="ny-field-label" id="new-agent-engine">{tr("Moteur")}</span>
            <div className="assistant-choice ny-engine-tiles" role="group" aria-labelledby="new-agent-engine">
              {LAUNCHABLE_ASSISTANTS.filter((id) => !assistants?.adminDisabled?.includes(id)).map((id) => {
                const meta = assistantMeta[id];
                const missing = assistants?.[id] === false;
                const { status, tone } = engineCardStatus(id, assistants, quotas);
                return <EngineTile key={id} id={id} label={meta.label} status={status} tone={tone} selected={assistant === id || compareWith.includes(id)} disabled={missing}
                  title={missing ? tr("{0} n'est pas installé sur ce PC", meta.label) : tr("{0} · Maj+clic pour comparer plusieurs modèles", meta.label)}
                  onClick={(event) => { if (event.shiftKey && id !== assistant) setCompareWith((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]); else { setAssistant(id); setCompareWith((list) => list.filter((item) => item !== id)); } }} />;
              })}
            </div>
            <MoreEnginesChoice api={api} registry={registry} reload={reloadRegistry} assistant={assistant} onSelect={setAssistant} AgentIcon={AgentIcon} />
            {compareWith.length > 0 && <p className="form-hint ny-compare-hint">{tr("Même demande envoyée à {0} : un fil par modèle, regroupés en équipe.", [assistant, ...compareWith].map((id) => assistantMeta[id]?.label || id).join(", "))} <button type="button" className="suggest-link" onClick={() => setCompareWith([])}>{tr("Un seul modèle")}</button></p>}
            {COMMAND_ASSISTANTS.includes(assistant) && <CustomCommandFields value={customCommand} onChange={setCustomCommand} acp={assistant === "acp"} />}
            <label htmlFor="name">{tr("Nom")}</label>
            <input id="name" value={name} onChange={(event) => setName(event.target.value)} placeholder={`Ex. ${assistant === "shell" ? tr("Serveur local") : tr("Refonte dashboard")}`} />
            <div className="form-row-between">
              <label htmlFor="description">{tr("Description")}{" "}<small className="label-optional">{tr("(rôle et utilité)")}</small></label>
              <button
                type="button"
                className="suggest-link"
                onClick={async () => {
                  setSuggesting(true);
                  try {
                    const q = new URLSearchParams({ name, assistant, cwd, projectId: projectId === SCRATCH_PROJECT ? "" : projectId });
                    const res = await api(`/api/sessions/suggest-description?${q}`);
                    if (res.description) setDescription(res.description);
                  } catch {} finally {
                    setSuggesting(false);
                  }
                }}
                disabled={suggesting}
              >
                {suggesting ? tr("Génération…") : tr(" Suggérer")}
              </button>
            </div>
            <textarea
              id="description"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={tr("À quoi sert cet agent ? Ex. Scraping web, tests mocks, refonte frontend...")}
            />
            <label htmlFor="first-prompt">{tr("Première demande")}{" "}<small className="label-optional">{tr("(facultatif)")}</small></label>
            <textarea id="first-prompt" rows={3} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={tr("Ce que l'agent doit faire dès son lancement")}
              onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(event, { background: event.altKey }); }} />
            <label htmlFor="project">{tr("Projet")}</label>
            <select id="project" value={projectId} onChange={(event) => {
              const nextProj = event.target.value;
              setProjectId(nextProj);
              setPermissionMode(projectDefaultMode(nextProj));
              if (nextProj && nextProj !== SCRATCH_PROJECT) setProjectLogo(true);
            }}><option value={SCRATCH_PROJECT}>{tr("Sans projet · brouillon")}</option><option value="">{tr("Sans projet · dossier nommé")}</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select>
            {assistant !== "shell" && <PermissionModeField value={permissionMode} onChange={setPermissionMode} assistant={assistant} yoloAvailable={Boolean(yoloFlag)}/>}
            {canBeAutonomous && <AutonomyFields yolo={yolo} agentName={name} agentDescription={description} projectId={projectId === SCRATCH_PROJECT ? null : projectId || null} value={autonomy} onChange={setAutonomy} assistant={assistant} restrictions={restrictions} hasProject={Boolean(projectId) && projectId !== SCRATCH_PROJECT} api={api}/>}
            <p className="form-hint">{cwd.trim() ? "" : projectId === SCRATCH_PROJECT ? tr("Dossier : brouillon à part, à transformer en projet plus tard depuis le menu du fil.") : projects.find((project) => project.id === projectId)?.rootPath ? tr("Dossier : celui du projet.") : projectId ? tr("Dossier : créé au nom du projet.") : name.trim() ? tr("Dossier : créé au nom de l’agent.") : tr("Dossier : dossier projets.")}</p>
            <details className="new-agent-options"><summary>{tr("Options")}</summary>
            <label htmlFor="cwd">{tr("Dossier de travail")}{" "}<small className="label-optional">{tr("(facultatif)")}</small></label>
            <input id="cwd" list="agent-directories" value={cwd} onChange={(event) => setCwd(event.target.value)} placeholder={tr("mon-dossier")} autoComplete="off" spellCheck="false" />
            <datalist id="agent-directories">{[...new Set(sessions.map((session) => session.cwd).filter(Boolean))].map((directory) => <option value={directory} key={directory} />)}</datalist>
            <p className="form-hint">{tr("Nom ou chemin. Créé automatiquement dans le dossier projets s’il n’existe pas.")}</p>
            <label className="checkbox-option"><input type="checkbox" checked={projectLogo} onChange={(event) => setProjectLogo(event.target.checked)} /><span><strong>{tr("Logo projet auto")}</strong><small>{tr("Cherche logo/icon dans dossier projet")}</small></span></label>
            <label className="checkbox-option"><input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} /><span><strong>{tr("Agent favori")}</strong><small>{tr("Affiché avant autres agents")}</small></span></label>
            {assistant !== "shell" && <RestrictionFields value={restrictions} onChange={setRestrictions} assistant={assistant} api={api}/>}
            </details>
            {error && <p className="form-error">{error}</p>}
            <p className="form-hint keyboard-hint">{tr("Ctrl+Entrée lance · Ctrl+Alt+Entrée lance en arrière-plan et prépare le suivant · Maj+clic sur un modèle pour en comparer plusieurs")}</p>
    </Modal>
  );
}

export function EditSessionModal({ session, projects, onClose, onSaved }) {
  const [name, setName] = useState(session.name);
  const [description, setDescription] = useState(session.description || "");
  const [suggesting, setSuggesting] = useState(false);
  const [assistant, setAssistant] = useState(session.assistant);
  const [permissionMode, setPermissionMode] = useState(permissionModeOf(session));
  const yolo = permissionMode === "full";
  const [editRegistry] = useEngineRegistry(api);
  const editYoloFlag = yoloFlagFor(session.assistant, editRegistry, assistantMeta[session.assistant]?.label);
  const [projectLogo, setProjectLogo] = useState(session.projectId ? session.projectLogo !== false : Boolean(session.projectLogo));
  const [projectId, setProjectId] = useState(session.projectId || "");
  const [favorite, setFavorite] = useState(Boolean(session.favorite));
  const [shared, setShared] = useState(Boolean(session.shared));
  const [todoTracking, setTodoTracking] = useState(session.todoTracking !== false);
  const [autoFresh, setAutoFresh] = useState(session.autoFresh !== false);
  const [autonomy, setAutonomy] = useState(null);
  const [restrictions, setRestrictions] = useState(session.restrictions || null);
  const savedSettings = useRef(null);
  const canBeAutonomous = session.assistant === "claude" || session.assistant === "codex";
  useEffect(() => {
    if (!canBeAutonomous && session.assistant === "shell") return undefined;
    let active = true;
    api(`/api/sessions/${encodeURIComponent(session.id)}/autonomy`).then((result) => {
      if (!active) return;
      savedSettings.current = result.settings;
      setAutonomy(autonomyFormFrom(result.settings));
      setRestrictions(result.settings?.restrictions || null);
    }).catch(() => {});
    return () => { active = false; };
  }, [session.id]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      if (assistant !== session.assistant && !(await noyauConfirm(tr("Basculer « {0} » vers {1} ? L'agent actuel est arrêté et le nouveau reprend la dernière conversation.", name, assistantMeta[assistant]?.label), { title: tr("Changer de fournisseur"), confirmLabel: tr("Basculer") }))) {
        setLoading(false);
        return;
      }
      // A teammate with write access may only change the engine; the other settings stay with the owner.
      if (session.canEdit === false) {
        if (assistant !== session.assistant) {
          const moved = await api(`/api/sessions/${session.id}/migrate`, { method: "POST", body: JSON.stringify({ target: assistant }) });
          onSaved(moved.session || { ...session, assistant }, { switched: true });
        } else onClose();
        return;
      }
      const result = await api(`/api/sessions/${session.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          description: description.trim(),
          assistant,
          permissionMode,
          projectLogo,
          projectId: projectId || null,
          favorite,
          shared,
          todoTracking,
          autoFresh,
        }),
      });
      if (session.assistant !== "shell" && autonomy) await saveAgentControls(session.id, { autonomy, restrictions, assistant, saved: savedSettings.current }, api);
      onSaved(result.session, { switched: Boolean(result.switched) });
      if (result.switched && !result.history) noyauAlert(tr("Aucun historique lisible: le nouvel agent repart de l'état du dépôt."));
      if (result.pending) noyauAlert(tr("Mode permissions appliqué après prochaine réponse agent."));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  const fieldsDirty = useDirty({ name, description, assistant, permissionMode, projectLogo, projectId, favorite, shared, todoTracking, autoFresh });
  const controlsDirty = useDirty({ autonomy, restrictions }, autonomy !== null);
  return (
    <Modal onClose={onClose} size="md" phone="full" as="form" onSubmit={submit} className="edit-agent-modal" title={tr("Éditer")} dirty={!loading && (fieldsDirty || controlsDirty)}
      actions={[
        { key: "cancel", label: tr("Annuler"), dismiss: true },
        { key: "save", type: "submit", variant: "primary", disabled: loading, busy: loading, label: loading ? tr("Application…") : tr("Enregistrer") },
      ]}>
          <label htmlFor="edit-name">{tr("Nom")}</label>
          <input id="edit-name" value={name} onChange={(event) => setName(event.target.value)} />
          <div className="form-row-between">
            <label htmlFor="edit-description">{tr("Description")}{" "}<small className="label-optional">{tr("(rôle et utilité)")}</small></label>
            <button
              type="button"
              className="suggest-link"
              onClick={async () => {
                setSuggesting(true);
                try {
                  const q = new URLSearchParams({ name, assistant, cwd: session.cwd || "", projectId });
                  const res = await api(`/api/sessions/suggest-description?${q}`);
                  if (res.description) setDescription(res.description);
                } catch {} finally {
                  setSuggesting(false);
                }
              }}
              disabled={suggesting}
            >
              {suggesting ? tr("Génération…") : tr(" Suggérer")}
            </button>
          </div>
          <textarea
            id="edit-description"
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={tr("À quoi sert cet agent ?")}
          />
          {["codex", "claude", "antigravity"].includes(session.assistant) && <>
            <label htmlFor="edit-assistant">{tr("Agent")}</label>
            <select id="edit-assistant" value={assistant} onChange={(event) => setAssistant(event.target.value)}>
              {[["codex", tr("Codex")], ["claude", tr("Claude")], ["antigravity", tr("Antigravity")]].filter(([id]) => id === session.assistant || !restrictions || restrictions.engines.includes(id)).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
            </select>
            {assistant !== session.assistant && <p className="form-hint">{tr("Bascule immédiate: historique de la dernière conversation transmis au nouvel agent.")}</p>}
          </>}
          <label htmlFor="edit-project">{tr("Projet")}</label>
          <select id="edit-project" value={projectId} onChange={(event) => {
            const nextProj = event.target.value;
            setProjectId(nextProj);
            if (nextProj) setProjectLogo(true);
          }}><option value="">{tr("Sans projet")}</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select>
          {session.assistant !== "shell" && <PermissionModeField value={permissionMode} onChange={setPermissionMode} assistant={session.assistant} yoloAvailable={Boolean(editYoloFlag)} name="edit-permission-mode"/>}
          <label className="checkbox-option"><input type="checkbox" checked={projectLogo} onChange={(event) => setProjectLogo(event.target.checked)} /><span><strong>{tr("Logo projet auto")}</strong><small>{tr("Remplace icône agent si logo trouvé")}</small></span></label>
          <label className="checkbox-option"><input type="checkbox" checked={favorite} onChange={(event) => setFavorite(event.target.checked)} /><span><strong>{tr("Agent favori")}</strong><small>{tr("Affiché avant autres agents")}</small></span></label>
          <label className="checkbox-option"><input type="checkbox" checked={shared} onChange={(event) => setShared(event.target.checked)} /><span><strong>{tr("Partager l’agent")}</strong><small>{tr("Visible et utilisable depuis les autres profils")}</small></span></label>
          <label className="checkbox-option"><input type="checkbox" checked={todoTracking} onChange={(event) => setTodoTracking(event.target.checked)} /><span><strong>{tr("Suivre les demandes dans Tâches")}</strong><small>{tr("Chaque demande envoyée à cet agent est notée dans les tâches du projet.")}</small></span></label>
          {["codex", "claude", "antigravity"].includes(session.assistant) && <label className="checkbox-option"><input type="checkbox" checked={autoFresh} onChange={(event) => setAutoFresh(event.target.checked)} /><span><strong>{tr("Relance automatique si contexte saturé")}</strong><small>{tr("Repart sur un contexte propre quand il est libre, au plus une fois par heure")}</small></span></label>}
          {canBeAutonomous && assistant === session.assistant && autonomy && <AutonomyFields yolo={yolo} agentName={name} agentDescription={description} projectId={projectId || null} value={autonomy} onChange={setAutonomy} assistant={session.assistant} restrictions={restrictions} hasProject={Boolean(projectId)} api={api} sessionId={session.id} wasEnabled={Boolean(savedSettings.current?.enabled)}/>}
          {session.assistant !== "shell" && <details className="new-agent-options"><summary>{tr("Moteurs et modèles autorisés")}</summary><RestrictionFields value={restrictions} onChange={setRestrictions} assistant={assistant} api={api}/></details>}
          {session.permissionRestartPending && <p className="form-hint">{tr("Changement permissions en attente prochaine réponse.")}</p>}
          {error && <p className="form-error">{error}</p>}
    </Modal>
  );
}
