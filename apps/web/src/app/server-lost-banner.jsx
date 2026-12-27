// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { tr } from "../i18n.js";
import { isNative } from "../native-mobile.js";
import { appPath, reconnect } from "./client-reload.js";
import "./server-lost-banner.css";

// The app keeps trying on its own. A certificate the browser no longer accepts needs the person: « Reconnect » loads
// the page again where they are, past the cached copy that hides the browser's warning.
export function ServerLostBanner({ sessionId = null, view = "" }) {
  const destination = sessionId ? { session: sessionId } : view && view !== "dashboard" ? { view } : {};
  return (
    <Banner tone="warning" className="nysl" title={tr("app.serverSilent")} action={
      <Button size="sm" variant="primary" onClick={() => reconnect(appPath({ ...destination, reconnect: Date.now() }))}>{tr("common.reconnect")}</Button>
    }>{isNative ? tr("app.serverLostRetrying") : tr("app.checkAgainAcceptWarning")}</Banner>
  );
}
