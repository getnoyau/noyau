// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { AUTO_MODE_LISTS, MAX_AUTO_MODE_RULES, MAX_FINISH_COMMANDS, PERMISSION_PRESETS, finishRules } from "../../../packages/shared/agent-guardrails.js";
import "./permission-modes.css";
import "./agent-guardrails.css";

export const PRESET_META = {
  safe: { icon: "lock", label: "guardrails.presetSafe", hint: "guardrails.presetSafeHint" },
  auto: { icon: "check", label: "guardrails.presetAuto", hint: "guardrails.presetAutoHint" },
  free: { icon: "alert", label: "guardrails.presetFree", hint: "guardrails.presetFreeHint" },
};

const FINISH_CHECKS = [
  ["tests", "guardrails.checkTests"],
  ["build", "guardrails.checkBuild"],
  ["version", "guardrails.checkVersion"],
];

const AUTO_MODE_LABEL = {
  environment: ["guardrails.autoEnvironment", "guardrails.autoEnvironmentExample"],
  allow: ["guardrails.autoAllow", "guardrails.autoAllowExample"],
  softDeny: ["guardrails.autoSoftDeny", "guardrails.autoSoftDenyExample"],
  hardDeny: ["guardrails.autoHardDeny", "guardrails.autoHardDenyExample"],
};

// Project rules for Claude's auto mode, one sentence per line; blank lines go away on the server.
// nativeAuto === false: a project from before presets, whose agents keep their flags until Claude's auto mode is turned on.
function AutoModeFields({ value, onChange, nativeAuto, onNativeAuto }) {
  return <fieldset className="guardrail-field guardrail-finish" data-testid="guardrails-auto-mode">
    <legend>{tr("guardrails.autoTitle")}</legend>
    {nativeAuto !== undefined && onNativeAuto && <label className="guardrail-check" data-testid="guardrails-native-auto">
      <input type="checkbox" checked={nativeAuto} onChange={(event) => onNativeAuto(event.target.checked)}/>
      <span>{tr("guardrails.nativeAuto")}</span>
    </label>}
    {nativeAuto === false && <small className="guardrail-note">{tr("guardrails.nativeAutoOff")}</small>}
    {AUTO_MODE_LISTS.map((list) => (
      <label key={list} className="guardrail-commands guardrail-rules">
        <span>{tr(AUTO_MODE_LABEL[list][0])}</span>
        <textarea rows={2} value={(value?.[list] || []).join("\n")} placeholder={tr(AUTO_MODE_LABEL[list][1])}
          onChange={(event) => onChange({ ...value, [list]: event.target.value ? event.target.value.split("\n").slice(0, MAX_AUTO_MODE_RULES) : [] })}/>
      </label>
    ))}
    <small className="guardrail-note">{tr("guardrails.autoNote")}</small>
  </fieldset>;
}

// Choice of permission preset: project settings, and the per-agent override (with "project default").
export function PresetField({ value, onChange, name = "permission-preset", legend = "guardrails.permissions", projectDefault = null }) {
  const options = projectDefault ? [null, ...PERMISSION_PRESETS] : PERMISSION_PRESETS;
  return <fieldset className="permission-mode-field guardrail-field">
    <legend>{tr(legend)}</legend>
    {options.map((preset) => {
      const meta = preset ? PRESET_META[preset] : null;
      return <label key={preset || "default"} className={`${value === preset ? "active" : ""} preset-${preset || "default"}`}>
        <input type="radio" name={name} value={preset || ""} checked={value === preset} onChange={() => onChange(preset)}/>
        {meta && <AppIcon name={meta.icon} size={15}/>}
        <span><strong>{meta ? tr(meta.label) : tr("guardrails.projectDefault")}</strong><small>{meta ? tr(meta.hint) : tr("guardrails.projectDefaultHint", tr(PRESET_META[projectDefault].label))}</small></span>
      </label>;
    })}
  </fieldset>;
}

// Project guardrails: preset, secret protection and what an agent must do before it finishes.
export function GuardrailsFields({ value, onChange, ownStopHook = false }) {
  const rules = finishRules(value.finishRules);
  const setRules = (change) => onChange({ ...value, finishRules: { ...rules, ...change } });
  return <div className="guardrails-fields" data-testid="project-guardrails">
    <PresetField value={value.permissionPreset} onChange={(permissionPreset) => onChange({ ...value, permissionPreset })}/>
    {value.permissionPreset === "auto" && <AutoModeFields value={value.autoMode} onChange={(autoMode) => onChange({ ...value, autoMode })}
      nativeAuto={value.nativeAuto} onNativeAuto={value.nativeAuto === undefined ? null : (nativeAuto) => onChange({ ...value, nativeAuto })}/>}
    <fieldset className="permission-mode-field guardrail-field">
      <legend>{tr("guardrails.secrets")}</legend>
      {[["ask", "guardrails.secretsAsk", "guardrails.secretsAskHint"], ["allow", "guardrails.secretsAllow", "guardrails.secretsAllowHint"]].map(([mode, label, hint]) => (
        <label key={mode} className={value.agentSecrets === mode ? "active" : ""}>
          <input type="radio" name="agent-secrets" value={mode} checked={value.agentSecrets === mode} onChange={() => onChange({ ...value, agentSecrets: mode })}/>
          <span><strong>{tr(label)}</strong><small>{tr(hint)}</small></span>
        </label>
      ))}
    </fieldset>
    <fieldset className="guardrail-field guardrail-finish">
      <legend>{tr("guardrails.finishTitle")}</legend>
      {FINISH_CHECKS.map(([key, label]) => (
        <label key={key} className="guardrail-check">
          <input type="checkbox" checked={rules[key]} onChange={(event) => setRules({ [key]: event.target.checked })}/>
          <span>{tr(label)}</span>
        </label>
      ))}
      <label className="guardrail-commands">
        <span>{tr("guardrails.commands")}</span>
        <textarea rows={3} value={(value.finishRules?.commands || []).join("\n")} placeholder="npm run lint" spellCheck={false}
          onChange={(event) => setRules({ commands: event.target.value.split("\n").slice(0, MAX_FINISH_COMMANDS) })}/>
      </label>
      <small className="guardrail-note">{tr("guardrails.finishNote")}</small>
      {ownStopHook && <p className="guardrail-own-hook" role="note" data-testid="guardrails-own-stop-hook">{tr("guardrails.ownStopHook")}</p>}
    </fieldset>
  </div>;
}
