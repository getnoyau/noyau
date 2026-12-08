// SPDX-License-Identifier: AGPL-3.0-only
// The agent waits for the user in its mission browser (captcha, SMS code, sign-in): one tap opens it in take-over mode,
// or, when the user's Chrome is paired (or waiting for approval), in that Chrome, where bot checks pass.
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { BotCheckNotice, OpenInMyBrowser } from "../mission-browser/bot-check-notice.jsx";
import { ChromeChoice, suitsUserChrome, useUserChrome } from "../mission-browser/continue-in-chrome.jsx";
import { ClampedText } from "../mission-browser/clamped-text.jsx";

export function openBrowserPane() {
  window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "browser" } }));
}

export function BrowserAskCard({ ask, api = null, sessionId = "" }) {
  const wantsChrome = Boolean(api && sessionId && !ask.lent && !ask.inChrome && suitsUserChrome(ask));
  const chrome = useUserChrome({ api: wantsChrome ? api : null, sessionId, url: ask.url, paired: Boolean(ask.chrome), onStarted: openBrowserPane });
  const offersChrome = wantsChrome && chrome.available;
  const isPaneMain = !offersChrome && !ask.botCheck;
  return (
    <div className="agent-chat-secret-card agent-chat-browser-ask" role="status" data-testid="browser-ask-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title">
          <AppIcon name="globe" size={15} />
          <strong>{tr("missionBrowser.yourTurn")}</strong>
        </span>
      </div>
      <ClampedText text={ask.reason} className="agent-chat-browser-ask-reason" />
      {ask.botCheck && !offersChrome && !ask.inChrome && <BotCheckNotice withButton={false} />}
      {offersChrome && <ChromeChoice chrome={chrome} />}
      <div className="agent-chat-secret-row">
        {ask.botCheck && !offersChrome && !ask.inChrome && <OpenInMyBrowser url={ask.url} isPrimary />}
        <button type="button" className={`${isPaneMain ? "primary" : "ghost"} agent-chat-secret-save`} onClick={openBrowserPane} data-testid="browser-ask-open">{tr(ask.inChrome ? "missionBrowser.showMyChrome" : "conversation.browserAskOpen")}</button>
      </div>
    </div>
  );
}
