// SPDX-License-Identifier: AGPL-3.0-only
// The agent waits for the user in its mission browser (captcha, SMS code, sign-in): one tap opens it in take-over mode,
// or, when the user's Chrome is paired (or waiting for approval), in that Chrome, where bot checks pass.
import React, { useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { BotCheckNotice, OpenInMyBrowser } from "../mission-browser/bot-check-notice.jsx";
import { ChromeRequests, ContinueInChromeButton, suitsUserChrome, useUserChrome } from "../mission-browser/continue-in-chrome.jsx";
import { CaptchaCard } from "../screen-control/captcha-card.jsx";
import { openScreenPane } from "../screen-control/screen-steps.js";
import { ClampedText } from "../mission-browser/clamped-text.jsx";
// The card also shows in a playbook run, where the conversation styles may not be loaded yet.
import "../agent-conversation.css";

export function openBrowserPane() {
  window.dispatchEvent(new CustomEvent("noyau:open-timeline", { detail: { pane: "browser" } }));
}

// onOpen: where "Open the browser" leads (the conversation's side pane by default, the run's own pane in a playbook).
// ask.screen: the agent asks on the computer's real screen instead of a browser.
// onChrome: the agent already works in a tab of the user's Chrome, brought to the front by this button.
export function BrowserAskCard({ ask, api = null, sessionId = "", onOpen = ask.screen ? openScreenPane : openBrowserPane, onChrome = null }) {
  const wantsChrome = Boolean(api && sessionId && !onChrome && !ask.screen && !ask.lent && !ask.inChrome && suitsUserChrome(ask));
  const chrome = useUserChrome({ api: wantsChrome ? api : null, sessionId, url: ask.url, paired: Boolean(ask.chrome), onStarted: onOpen });
  const offersChrome = wantsChrome && chrome.available;
  // A hand-over already running: the same button only shows it.
  const showsChrome = offersChrome || Boolean(ask.inChrome);
  const isPaneMain = !showsChrome && !ask.botCheck;
  const [allowError, setAllowError] = useState("");
  const site = ask.approval?.site || "";
  const allow = () => api(`/api/sessions/${encodeURIComponent(sessionId)}/browser/allow`, { method: "POST", body: JSON.stringify({ site }) })
    .then(() => setAllowError(""), (failure) => setAllowError(failure.message));
  if (ask.captcha && ask.screen && api && sessionId) return <CaptchaCard ask={ask} api={api} sessionId={sessionId} />;
  return (
    <div className="agent-chat-secret-card agent-chat-browser-ask" role="status" data-testid="browser-ask-card">
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title">
          <AppIcon name={ask.screen ? "screen" : "globe"} size={15} />
          <strong>{tr(ask.screen ? "screenControl.yourTurn" : "missionBrowser.yourTurn")}</strong>
        </span>
      </div>
      {ask.reason && <ClampedText text={ask.reason} className="agent-chat-browser-ask-reason" />}
      {site && api && <div className="agent-chat-secret-row" data-testid="browser-ask-allow">
        <span className="agent-chat-browser-ask-reason">{tr("playbooks.siteNeedsOk", site.replace(/^https?:\/\//, ""))}</span>
        <button type="button" className="primary agent-chat-secret-save" onClick={allow}><AppIcon name="lock" size={14} />{tr("playbooks.allowSite")}</button>
      </div>}
      {allowError && <p className="agent-chat-secret-error" role="alert">{allowError}</p>}
      {ask.botCheck && !showsChrome && <BotCheckNotice withButton={false} />}
      {offersChrome && <ChromeRequests chrome={chrome} />}
      <div className="agent-chat-secret-row">
        {onChrome && <button type="button" className="primary agent-chat-secret-save" onClick={onChrome} data-testid="browser-ask-see-chrome"><AppIcon name="external" size={14} />{tr("playbooks.seeInChrome")}</button>}
        {showsChrome && <ContinueInChromeButton onClick={ask.inChrome ? onOpen : chrome.continue} busy={ask.inChrome ? "" : chrome.busy} />}
        {ask.botCheck && !showsChrome && <OpenInMyBrowser url={ask.url} isPrimary />}
        {!ask.inChrome && <button type="button" className={`${isPaneMain && !onChrome ? "primary" : "ghost"} agent-chat-secret-save`} onClick={onOpen} data-testid="browser-ask-open">{tr(ask.screen ? "screenControl.openScreen" : "conversation.browserAskOpen")}</button>}
      </div>
    </div>
  );
}
