// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr, LOCALE } from "../i18n.js";
import { Skeleton } from "../ui/skeleton.jsx";
import { ProjectFiles } from "./lazy-views.jsx";
import { assistantMeta } from "./engines.js";
import { projectFilesMemo } from "./view-cache.js";
import { activeProfileId } from "./profile.js";
import { api } from "./api.js";

// Date courte et de largeur stable pour la colonne « Modifié » : heure aujourd'hui, jour et mois sinon.
function fileDateLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

const projectFilesKit = { api, memo: projectFilesMemo, profileId: () => activeProfileId(), assistantMeta, dateLabel: (value) => fileDateLabel(value) };

export function ProjectFilesSection({ project, agents, onOpenAgent }) {
  return <React.Suspense fallback={<Skeleton kind="files" count={5} className="pf-chunk-skeleton" label={tr("app.loadingFiles")} />}><ProjectFiles project={project} agents={agents} onOpenAgent={onOpenAgent} kit={projectFilesKit} /></React.Suspense>;
}
