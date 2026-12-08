// SPDX-License-Identifier: AGPL-3.0-only
// The page is a bot check (Cloudflare, hCaptcha, reCAPTCHA): the site refuses the automated browser even for a
// person's click, so the way through is the user's own browser.
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "./bot-check-notice.css";

export function OpenInMyBrowser({ url, isPrimary = false }) {
  if (!/^https?:\/\//i.test(url || "")) return null;
  return (
    <a className={`ny-btn bot-check-open${isPrimary ? " ny-btn--primary" : ""}`} href={url} target="_blank" rel="noopener noreferrer" data-testid="bot-check-open">
      <AppIcon name="external" size={14} />
      <span>{tr("missionBrowser.openInMyBrowser")}</span>
    </a>
  );
}

// url: the page to open in the user's own browser.
export function BotCheckNotice({ url, withButton = true }) {
  return (
    <div className="bot-check-notice" role="note" data-testid="bot-check-notice">
      <span className="bot-check-notice-text"><AppIcon name="alert" size={14} /><span>{tr("missionBrowser.botCheck")}</span></span>
      {withButton && <OpenInMyBrowser url={url} />}
    </div>
  );
}
