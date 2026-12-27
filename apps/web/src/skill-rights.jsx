// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, trKey } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./skill-rights.css";

// The question asked before an imported skill is installed with rights of its own. Shared by the Skills page and the
// tool import. onAnswer("remove" | "keep").

const ASKS = {
  tools: trKey("skillRights.tools"), hooks: trKey("skillRights.hooks"), commands: trKey("skillRights.commands"),
  agent: trKey("skillRights.agent"), mcp: trKey("skillRights.mcp"), unreadable: trKey("skillRights.unreadable"),
};

export const leftOutText = (leftOut) => (leftOut?.length ? tr("skillRights.leftOut", leftOut.flatMap((item) => item.files.map((file) => `${item.name}/${file}`)).join(", ")) : "");

export function SkillRightsDialog({ skills, onAnswer, onClose }) {
  const keepable = skills.some((skill) => skill.readable);
  return <Modal className="skill-rights" size="md" tone="accent" title={tr("skillRights.title")} onClose={onClose} actions={[
    { key: "cancel", label: tr("common.cancel"), dismiss: true },
    ...(keepable ? [{ key: "keep", label: tr("skillRights.keep"), onClick: () => onAnswer("keep") }] : []),
    { key: "remove", label: tr("skillRights.remove"), variant: "primary", onClick: () => onAnswer("remove") },
  ]}>
    <p className="skill-rights-lead">{tr("skillRights.lead")}</p>
    {skills.map((skill) => <section key={skill.name} className="skill-rights-skill" data-testid={`skill-rights-${skill.name}`}>
      <h4>{skill.name}</h4>
      <ul>
        {skill.asks.map((ask, index) => <li key={index}>
          <span>{tr(ASKS[ask.kind])}{ask.file ? ` (${ask.file})` : ""}</span>
          {ask.detail && <pre>{ask.detail}</pre>}
        </li>)}
      </ul>
      {!skill.readable && keepable && <p>{tr("skillRights.neverKept")}</p>}
      {skill.hidden.length > 0 && <p>{tr("skillRights.leftOut", skill.hidden.join(", "))}</p>}
    </section>)}
  </Modal>;
}
