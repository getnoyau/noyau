// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { tr } from "../i18n.js";
import "./server-lost-banner.css";

// The app keeps trying on its own; « Retry now » skips the wait, « Reload » shows a certificate warning the cached page hides.
export function ServerLostBanner({ onRetry, onReload }) {
  const [isRetrying, setIsRetrying] = useState(false);
  const retry = async () => {
    setIsRetrying(true);
    try { await onRetry(); } finally { setIsRetrying(false); }
  };
  return (
    <Banner tone="warning" className="nysl" title={tr("app.serverUnreachablePage")} action={<>
      <Button size="sm" onClick={onReload} title={tr("app.ifNoyausAddressCertificateChanged")}>{tr("common.reload")}</Button>
      <Button size="sm" variant="primary" busy={isRetrying} onClick={retry}>{tr("offline.retryNow")}</Button>
    </>}>{tr("app.serverLostRetrying")}</Banner>
  );
}
