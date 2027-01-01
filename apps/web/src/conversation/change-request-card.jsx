// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks for a change of its project's settings: what the server says it does, and one tap to allow it.
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { LANGUAGE, tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { BrowserEffect } from "./change-browser-effect.jsx";
import { CommentsEffect, startsPublishing } from "./change-comments-effect.jsx";
import { PlaybookEffect } from "./change-playbook-effect.jsx";
import { SocialEffect, socialAllowLabel } from "./change-social-effect.jsx";
import { changeTitle } from "./change-request-title.js";
import { useArmed } from "../views/comments/use-armed.js";
import "./change-request-card.css";

const EFFECTS = { comments: CommentsEffect, playbook: PlaybookEffect, browser: BrowserEffect, social: SocialEffect };
// The button says what the tap does.
function allowLabel({ kind, effect }) {
  if (kind === "browser") return tr("changes.createBrowser");
  if (kind === "social") return socialAllowLabel(effect);
  if (kind === "playbook") return tr(effect.opens ? "changes.saveAndOpen" : effect.publishing.length ? "changes.startAndPublish" : "changes.startPlaybook");
  return tr(startsPublishing(effect) ? "changes.allowAndPublish" : "connect.allow");
}

// Mounted again for each new effect, so that a tap meant for the old one does nothing.
export function ChangeRequestCard({ request, isBusy = false, error = "", onDecide, onClose }) {
  const isArmed = useArmed();
  const { agent, project, effect, status, digest } = request;
  const title = changeTitle(request);
  const hasFailed = status === "failed";
  const Effect = EFFECTS[request.kind];
  return (
    <section className="agent-chat-secret-card chg-card" aria-label={title} data-testid="change-request-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title"><AppIcon name="settings" size={15} /><strong>{title}</strong></span>
        <span className="agent-chat-secret-badge">{tr(hasFailed ? "changes.failed" : "changes.badge")}</span>
      </div>
      {request.isOutdated && !hasFailed && <Banner tone="warning" title={tr("changes.outdatedTitle")}>{tr("changes.outdatedBody")}</Banner>}
      {request.isUnprompted && !hasFailed && <Banner tone="warning" title={tr("changes.unpromptedTitle")}>{tr("changes.unpromptedBody", agent.name)}</Banner>}
      <dl className="chg-rows">
        <div><dt>{tr("changes.askedBy")}</dt><dd>{agent.name}</dd></div>
        <div><dt>{tr("common.project")}</dt><dd>{project.name}</dd></div>
      </dl>
      <Effect effect={effect} />
      {(error || request.error) && <p className="agent-chat-secret-error" role="alert">{error || tr(request.error)}</p>}
      <div className="chg-actions">
        {hasFailed ? <Button variant="ghost" onClick={() => onClose(request.id)}>{tr("common.close")}</Button> : <>
          <Button variant="ghost" disabled={isBusy} onClick={() => onDecide(request, false)}>{tr("chromeExtension.refuse")}</Button>
          <Button variant="primary" disabled={isBusy || !isArmed} onClick={() => onDecide(request, true, { body: { digest, language: LANGUAGE } })}>{isBusy ? tr("common.working") : allowLabel(request)}</Button>
        </>}
      </div>
    </section>
  );
}
