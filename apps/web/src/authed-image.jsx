// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { readProjectFile } from "./project-file-transport.js";
import { sessionAuthHeaders } from "./session-token.js";

// The native app talks to a remote server with a bearer token: a bare <img src="/api/..."> carries no auth there.
export function AuthedImage({ url, profileId, alt = "", fallback = null, className }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;
    setSrc("");
    setFailed(false);
    const headers = sessionAuthHeaders();
    if (profileId) headers["x-noyau-profile"] = profileId;
    readProjectFile(url, { headers })
      .then((blob) => {
        if (cancelled) return;
        if (!blob.size) { setFailed(true); return; }
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url, profileId]);
  if (failed) return fallback;
  if (!src) return <span className="authed-image-pending" aria-hidden="true" />;
  return <img src={src} alt={alt} className={className} onError={() => setFailed(true)} />;
}
