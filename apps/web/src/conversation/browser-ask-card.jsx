// SPDX-License-Identifier: AGPL-3.0-only
// The agent waits for the user in its mission browser (captcha, SMS code, sign-in): one tap opens it in take-over mode.
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { BotCheckNotice, OpenInMyBrowser } from "../mission-browser/bot-check-notice.jsx";

export function openBrowserPane() {
  window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "browser" } }));
}

export function BrowserAskCard({ ask }) {
  return (
    <div className="agent-chat-secret-card agent-chat-browser-ask" role="status" data-testid="browser-ask-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title">
          <AppIcon name="globe" size={15} />
          <strong>{tr("missionBrowser.yourTurn")}</strong>
        </span>
      </div>
      <p className="agent-chat-browser-ask-reason">{ask.reason}</p>
      {ask.botCheck && <BotCheckNotice withButton={false} />}
      <div className="agent-chat-secret-row">
        {ask.botCheck && <OpenInMyBrowser url={ask.url} isPrimary />}
        <button type="button" className={`${ask.botCheck ? "ny-btn" : "primary"} agent-chat-secret-save`} onClick={openBrowserPane}>{tr("conversation.browserAskOpen")}</button>
      </div>
    </div>
  );
}
