// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { SettingSwitch } from "./shell/setting-switch.jsx";
import { playTones, setSoundKindEnabled, soundKindEnabled } from "./agent-sounds.js";
import { tr, trKey } from "./i18n.js";
import "./alert-sound-settings.css";

const KINDS = [
  { kind: "waiting", title: trKey("Son « l'agent attend ta réponse »"), hint: trKey("Accord doux qui descend : question, validation ou choix à faire.") },
  { kind: "done", title: trKey("Son « l'agent a terminé »"), hint: trKey("Deux notes qui montent : la réponse est prête, rien d'urgent.") },
];

// One switch per alert kind, under the global sound switch; « Écouter » plays it even when the kind is off.
export function AlertSoundSettings({ onSaved }) {
  const [enabled, setEnabled] = useState(() => Object.fromEntries(KINDS.map(({ kind }) => [kind, soundKindEnabled(kind)])));
  const change = (kind, on) => {
    setSoundKindEnabled(kind, on);
    setEnabled((current) => ({ ...current, [kind]: on }));
    if (on) playTones(kind);
    onSaved?.();
  };
  return KINDS.map(({ kind, title, hint }) => <article key={kind} className="alert-sound-setting" data-sound-kind={kind}>
    <span className="setting-symbol"><AppIcon name={kind === "waiting" ? "chat" : "check"}/></span>
    <div><strong>{tr(title)}</strong><small>{enabled[kind] ? tr(hint) : tr("Coupé")}</small></div>
    <button type="button" className="ghost" onClick={() => playTones(kind, { force: true })} aria-label={tr("Écouter : {0}", tr(title))}>{tr("Écouter")}</button>
    <SettingSwitch checked={enabled[kind]} onChange={(on) => change(kind, on)} label={tr(title)}/>
  </article>);
}
