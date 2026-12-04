// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

// Sources du menu « @ » en plus des agents : fichiers du dossier (cherchés côté serveur) et modèles.
export function useMentionSources({ api, sessionId, active, query }) {
  const [files, setFiles] = useState([]);
  const [models, setModels] = useState(null);
  useEffect(() => { setModels(null); setFiles([]); }, [sessionId]);
  useEffect(() => {
    if (!active || models) return undefined;
    let live = true;
    api(`/api/sessions/${encodeURIComponent(sessionId)}/mention-models`).then((result) => { if (live) setModels(result.models || []); }).catch(() => { if (live) setModels([]); });
    return () => { live = false; };
  }, [api, sessionId, active, models]);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      api(`/api/sessions/${encodeURIComponent(sessionId)}/files?q=${encodeURIComponent(query || "")}`).then((result) => { if (live) setFiles(result.files || []); }).catch(() => { if (live) setFiles([]); });
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [api, sessionId, active, query]);
  return { files, models: models || [] };
}
