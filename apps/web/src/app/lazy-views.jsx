// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { isNative } from "../native-mobile.js";
import { HelpPanel } from "../guide/help-center.jsx";
import { lazyView, reloadForStaleChunk, ViewLoadError } from "../view-skeleton.jsx";
import { leavingMsLeft } from "../stale-chunk.js";
import { SettingsView } from "../views/settings-view-lazy.js";
import { LazyViewLoading } from "./boot-screens.jsx";
import { QuotaStatsDialog, UsageDialog } from "../usage-dialogs.js";

// xterm and the conversation view load when an agent opens, or at idle after the first paint.
let LoadedTerminalView = null;
let agentViewLoading = null;
function loadAgentView() {
  agentViewLoading ??= import("../views/terminal-view.jsx").then((module) => {
    LoadedTerminalView = module.LoadedTerminalView;
  }, (error) => { agentViewLoading = null; throw error; });
  return agentViewLoading;
}
// Not before the agent list has arrived: on a slow link these 170 KB would delay it.
export let markAgentListLoaded = () => {};
const agentListLoaded = new Promise((resolve) => { markAgentListLoaded = resolve; });
export function preloadAgentViewWhenIdle() {
  const start = () => { loadAgentView().catch(() => {}).finally(() => { for (const load of [...OFFLINE_VIEW_LOADERS, loadSessionModals, SettingsView.preload, HelpPanel.preload, UsageDialog.preload, QuotaStatsDialog.preload]) load().catch(() => {}); }); };
  const idle = () => { if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(start, { timeout: 8000 }); else setTimeout(start, 3000); };
  Promise.race([agentListLoaded, new Promise((resolve) => setTimeout(resolve, 15_000))]).then(idle);
}

export const TeamLaunchDialog = React.lazy(() => import("../project-chat.jsx").then((module) => ({ default: module.TeamLaunchDialog })));
export const WorkflowsModal = React.lazy(() => import("../workflows-panel.jsx").then((module) => ({ default: module.WorkflowsModal })));
export const ProjectFiles = React.lazy(() => import("../project-files/project-files.jsx").then((module) => ({ default: module.ProjectFiles })));

const BANNER_RETRY_MS = 10_000;
// They sit outside every view: a load that fails (offline, an update under way) must not take the app down, and is tried again,
// as this is where Stop and the agents' requests are.
function lazyBanner(importBanner) {
  return function LazyBanner(props) {
    const [Banner, setBanner] = useState(null);
    useEffect(() => {
      let isGone = false;
      let timer = null;
      const load = () => importBanner().then(
        (loaded) => { if (!isGone) setBanner(() => loaded); },
        () => { if (!isGone) timer = setTimeout(load, BANNER_RETRY_MS); },
      );
      load();
      return () => { isGone = true; clearTimeout(timer); };
    }, []);
    return Banner && <Banner {...props} />;
  };
}
// The computer owner only: nobody else downloads it.
export const ScreenControlBanner = lazyBanner(() => import("../screen-control/screen-control-banner.jsx").then((module) => module.ScreenControlBanner));
export const CommentActionBanner = lazyBanner(() => import("../views/comments/comment-action-banner.jsx").then((module) => module.CommentActionBanner));

// Heavy views loaded on demand: the initial bundle stays light.
export const NotesView = React.lazy(() => import("../notes.jsx").then((module) => ({ default: module.NotesView })));
export const AdminPanel = React.lazy(() => import("../admin/admin-panel.jsx"));
export const AgentMapView = React.lazy(() => import("../agent-map.jsx"));

export const ShareDialog = React.lazy(() => import("../share-dialog.jsx"));
export const SharedView = React.lazy(() => import("../shared-view.jsx"));
export const MultichatView = React.lazy(() => import("../views/multichat-view.jsx"));
export const SkillsManagerView = React.lazy(() => import("../skills-manager.jsx"));
export const PlaybooksView = React.lazy(() => import("../playbooks-view.jsx"));
export const PlansView = React.lazy(() => import("../plans-view.jsx"));
export const SetupGuide = React.lazy(() => import("../setup-guide.jsx"));
export const MissionsView = React.lazy(() => import("../missions/missions-view.jsx"));

// Setup screens of the phone app, and its download links in a browser.
const loadMobileSetup = () => import("../mobile-setup.jsx");
export const preloadNativeSetup = () => { loadMobileSetup().catch(() => {}); };
export const NativeServerSetup = lazyView(loadMobileSetup, "NativeServerSetup", null);
const NativeDownloadsDialog = lazyView(loadMobileSetup, "NativeDownloadsDialog", null);
export function NativeDownloads({ api }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("noyau:open-install", show);
    return () => window.removeEventListener("noyau:open-install", show);
  }, []);
  return open && !isNative ? <NativeDownloadsDialog api={api} onClose={() => setOpen(false)} /> : null;
}

// Views that also work offline: fetched at idle so the service worker has them before the network drops.
const loadTodosView = () => import("../views/todos-view.jsx");
export const TodosView = lazyView(loadTodosView, "TodosView", "board");
export const ProjectsView = lazyView(() => import("../views/projects-view.jsx"), "ProjectsView", "list");
export const ProjectModal = lazyView(() => import("../views/project-modal.jsx"), "ProjectModal", null);
const OFFLINE_VIEW_LOADERS = [loadTodosView, () => import("../notes.jsx")];
// Session dialogs open on a click: fetched at idle so they show without a wait.
const loadSessionModals = () => import("../views/session-modals.jsx");
export const NewSessionModal = lazyView(loadSessionModals, "NewSessionModal", null);
export const EditSessionModal = lazyView(loadSessionModals, "EditSessionModal", null);

export function TerminalView(props) {
  const [ready, setReady] = useState(() => Boolean(LoadedTerminalView));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (ready || failed) return undefined;
    let alive = true;
    let timer = null;
    loadAgentView().then(() => { if (alive) setReady(true); }, (error) => { if (alive && !reloadForStaleChunk(error)) timer = setTimeout(() => setFailed(true), leavingMsLeft(error)); });
    return () => { alive = false; clearTimeout(timer); };
  }, [ready, failed]);
  if (failed) return <ViewLoadError title={tr("app.terminalCouldNotLoad")} onRetry={() => setFailed(false)} />;
  return ready ? <LoadedTerminalView {...props} /> : <LazyViewLoading />;
}
