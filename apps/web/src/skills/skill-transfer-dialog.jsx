// SPDX-License-Identifier: AGPL-3.0-only
// "Move or copy?": asked after a skill is dropped on a scope, and from the skill's menu.
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr, trKey } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Modal } from "../ui/modal.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Switch } from "../ui/switch.jsx";
import { NameField, RootPicker, isValidName } from "./skill-fields.jsx";
import { canReceiveSkill, planTransfer } from "./skill-transfer-plan.js";
import "./skill-transfer.css";

const enc = encodeURIComponent;
// Destinations of the picker, grouped by kind.
const SCOPE_GROUPS = [["global", trKey("skills.global")], ["project", trKey("common.projects")], ["agent", trKey("common.agents")], ["engine", trKey("admin.engines")], ["account", trKey("skills.claudeAccounts")]];
const ENDPOINT = { move: "move", copy: "duplicate" };
export const scopeLabel = (scope) => (scope?.kind === "global" ? tr("skills.global") : scope?.label || "");

function titleOf({ name, destination, canMove, isFixed }) {
  if (!isFixed) return canMove ? tr("skills.moveOrCopy", name) : tr("skills.copyTitle", name);
  return canMove ? tr("skills.moveOrCopyTo", name, scopeLabel(destination)) : tr("skills.copyTitleTo", name, scopeLabel(destination));
}

function ModeRow({ icon, label, children }) {
  return (
    <li>
      <AppIcon name={icon} size={16} />
      <div><strong>{label}</strong><p>{children}</p></div>
    </li>
  );
}

// transfer: { ref: { scope, root, name }, linked, toScope, isFixed }; isFixed when the scope was already chosen, by the drop for example.
export function SkillTransferDialog({ api, scopes, targets, transfer, onClose, onDone }) {
  const { ref, linked, isFixed } = transfer;
  const [toScope, setToScope] = useState(transfer.toScope);
  const [toRoot, setToRoot] = useState(0);
  const [typedName, setTypedName] = useState(null);
  const [isTurnedOn, setIsTurnedOn] = useState(true);
  const [busyMode, setBusyMode] = useState("");
  const [error, setError] = useState("");
  const source = scopes.find((scope) => scope.id === ref.scope);
  const destination = scopes.find((scope) => scope.id === toScope);
  const { canMove, isSamePlace, isNameTaken, suggestedName, taken } = planTransfer({ ref, linked, to: destination, toRoot });
  const name = isNameTaken ? typedName ?? suggestedName : ref.name;
  const canRun = isValidName(name) && !taken.has(name) && !busyMode;
  const canTurnOn = destination?.kind === "global" && targets.length > 0;
  const mainMode = canMove ? "move" : "copy";

  function chooseScope(id) {
    setToScope(id);
    setToRoot(0);
    setTypedName(null);
    setError("");
  }

  async function run(mode) {
    if (!canRun) return;
    setBusyMode(mode);
    setError("");
    try {
      const result = await api(`/api/skills/${enc(ref.scope)}/${ref.root}/${enc(ref.name)}/${ENDPOINT[mode]}`, { method: "POST", body: JSON.stringify({ toScope, toRoot, name }) });
      // The skill is there already: a link that fails is reported, not a failed move.
      const linkError = canTurnOn && isTurnedOn
        ? await api(`/api/skills/global/${result.root}/${enc(result.name)}/targets`, { method: "POST", body: JSON.stringify({ target: "all", enabled: true }) }).then(() => "", (reason) => reason.message)
        : "";
      onDone(result, linkError || (mode === "move" ? tr("skills.movedTo", result.name, scopeLabel(destination)) : tr("skills.copiedTo", result.name, scopeLabel(destination))), Boolean(linkError));
    } catch (reason) {
      setError(reason.message);
      setBusyMode("");
    }
  }

  return (
    <Modal as="form" className="skills-dialog skills-transfer" size="md" title={titleOf({ name: ref.name, destination, canMove, isFixed })} onClose={onClose} dismissible={!busyMode}
      onSubmit={(event) => { event.preventDefault(); run(mainMode); }}
      actions={[
        { key: "cancel", label: tr("common.cancel"), dismiss: true, disabled: Boolean(busyMode) },
        canMove && { key: "copy", label: tr("common.copy"), disabled: !canRun, busy: busyMode === "copy", onClick: () => run("copy"), "data-testid": "skill-transfer-copy" },
        { key: "main", label: canMove ? tr("skills.move") : tr("common.copy"), type: "submit", variant: "primary", disabled: !canRun, busy: busyMode === mainMode, "data-testid": `skill-transfer-${mainMode}` },
      ]}>
      {!isFixed && (
        <label className="skills-field">
          <span>{tr("skills.to")}</span>
          <select value={toScope} onChange={(event) => chooseScope(event.target.value)} autoFocus>
            {SCOPE_GROUPS.map(([kind, label]) => {
              const options = scopes.filter((scope) => scope.kind === kind && canReceiveSkill(scope));
              return options.length ? <optgroup key={kind} label={tr(label)}>{options.map((scope) => <option key={scope.id} value={scope.id}>{scopeLabel(scope)}</option>)}</optgroup> : null;
            })}
          </select>
        </label>
      )}
      <RootPicker scope={destination} value={toRoot} onChange={(root) => { setToRoot(root); setTypedName(null); }} />
      {isNameTaken && <NameField autoFocus={false} label={tr("skills.nameDestination")} value={name} onChange={setTypedName} error={taken.has(name) ? tr("skills.nameTaken", name) : ""} />}
      <ul className="skills-transfer-modes">
        {canMove && <ModeRow icon="swap" label={tr("skills.move")}>{tr("skills.moveExplained", scopeLabel(source))}{source?.kind === "global" && ` ${tr("skills.linksEnginesAccountsWillRemoved")}`}</ModeRow>}
        <ModeRow icon="copy" label={tr("common.copy")}>
          {linked === "global" ? tr("skills.copyOnlyGlobalLink") : linked ? tr("skills.copyOnlyLink") : isSamePlace ? tr("skills.copyOnlySamePlace") : tr("skills.copyExplained")}
        </ModeRow>
      </ul>
      {canTurnOn && (
        <SettingsRow className="skills-transfer-enable" label={tr("skills.enableEverywhere")} hint={tr("skills.enableEverywhereHint")}>
          <Switch checked={isTurnedOn} onChange={setIsTurnedOn} label={tr("skills.enableEverywhere")} />
        </SettingsRow>
      )}
      {error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}
