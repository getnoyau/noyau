// SPDX-License-Identifier: AGPL-3.0-only
// The agent waits for the user in its mission browser (captcha, SMS code, sign-in): one tap opens it in take-over mode,
// or, with Noyau for Chrome connected, in the user's own Chrome where bot checks pass.
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { BotCheckNotice, OpenInMyBrowser } from "../mission-browser/bot-check-notice.jsx";
import { ContinueInChrome, suitsUserChrome } from "../mission-browser/continue-in-chrome.jsx";
import { ChromeAccessPrompt } from "../mission-browser/chrome-access-prompt.jsx";
import { ClampedText } from "../mission-browser/clamped-text.jsx";

export function openBrowserPane() {
  window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "browser" } }));
}

export function BrowserAskCard({ ask, api = null, sessionId = "" }) {
  const canUseChrome = Boolean(api && sessionId && ask.chrome && !ask.lent && !ask.inChrome && suitsUserChrome(ask));
  const isPaneMain = !canUseChrome && !ask.botCheck;
  return (
    <div className="agent-chat-secret-card agent-chat-browser-ask" role="status" data-testid="browser-ask-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title">
          <AppIcon name="globe" size={15} />
          <strong>{tr("missionBrowser.yourTurn")}</strong>
        </span>
      </div>
      <ClampedText text={ask.reason} className="agent-chat-browser-ask-reason" />
      {ask.botCheck && !canUseChrome && !ask.inChrome && <BotCheckNotice withButton={false} />}
      {api && !ask.chrome && !ask.lent && <ChromeAccessPrompt api={api} />}
      <div className="agent-chat-secret-row">
        {canUseChrome && <ContinueInChrome api={api} sessionId={sessionId} url={ask.url} isPrimary onStarted={openBrowserPane} />}
        {ask.botCheck && !canUseChrome && !ask.inChrome && <OpenInMyBrowser url={ask.url} isPrimary />}
        <button type="button" className={`${isPaneMain ? "primary" : "ny-btn"} agent-chat-secret-save`} onClick={openBrowserPane} data-testid="browser-ask-open">{tr(ask.inChrome ? "missionBrowser.showMyChrome" : "conversation.browserAskOpen")}</button>
      </div>
    </div>
  );
}
