// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { LoadProblem, STUCK_MS, useRetryOnReturn } from "./load-problem.jsx";
import { leavingMsLeft, reloadIfReplaced } from "./stale-chunk.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A component whose code downloads on first render; `load` resolves to a module with a default export.
 * Use it in place of React.lazy, which keeps a failed download for ever: here the nearest Suspense shows its fallback, then
 * the part, or a message with Retry that goes away by itself once the download succeeds. `WhenMissing` replaces that message.
 */
export function lazyPart(load, WhenMissing = LoadProblem) {
  let Loaded = null;
  let download = null;
  let firstTry = null;
  let missingCount = 0;
  const listeners = new Set();
  const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  const current = () => Loaded;
  const fetchPart = () => (download ||= load().then((module) => { Loaded = module.default; for (const listener of [...listeners]) listener(); }, (error) => { download = null; throw error; }));
  const attempt = async ({ mayReload }) => {
    const outcome = fetchPart().catch(async (error) => {
      // Safari keeps the failure of a file the part depends on: once the server answers, only a reload gets it.
      if (mayReload && await reloadIfReplaced(error)) return wait(STUCK_MS);
      return wait(leavingMsLeft(error));
    });
    await Promise.race([outcome, wait(STUCK_MS)]);
  };
  function Missing(props) {
    React.useEffect(() => {
      missingCount += 1;
      // The next opening starts with the loading state again, not with this message.
      return () => { missingCount -= 1; if (!missingCount) firstTry = null; };
    }, []);
    return <WhenMissing {...props} onRetry={attempt} />;
  }
  function LazyPart(props) {
    const Ready = React.useSyncExternalStore(subscribe, current, current);
    if (Ready) return <Ready {...props} />;
    React.use(firstTry ||= attempt({ mayReload: !WhenMissing.isQuiet }));
    return props.open === false ? null : <Missing {...props} />;
  }
  LazyPart.preload = () => fetchPart().catch(() => {});
  return LazyPart;
}

/** The same, for a named export, behind its own `fallback` (nothing for a dialog). Once downloaded it renders at once. */
export function lazyComponent(load, name, fallback = null, WhenMissing = undefined) {
  const Part = lazyPart(() => load().then((module) => ({ default: module[name] })), WhenMissing);
  const LazyView = (props) => <React.Suspense fallback={fallback}><Part {...props} /></React.Suspense>;
  LazyView.displayName = name;
  LazyView.preload = Part.preload;
  return LazyView;
}

/** For a part with a plain stand-in (text before its formatting): nothing is announced, the download is only tried again. */
export function quietly(StandIn) {
  function QuietStandIn({ onRetry, ...props }) {
    const retry = React.useCallback(() => { void onRetry({ mayReload: false }); }, [onRetry]);
    useRetryOnReturn(retry);
    return <StandIn {...props} />;
  }
  QuietStandIn.isQuiet = true;
  return QuietStandIn;
}
