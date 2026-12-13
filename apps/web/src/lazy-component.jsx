// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { reloadForStaleChunk } from "./stale-chunk.js";

// A component that downloads on first render, behind `fallback` (nothing for a dialog).
// preload() fetches the chunk ahead; once it is in, the component renders at once, with no fallback frame.
export function lazyComponent(load, name, fallback = null) {
  let Loaded = null;
  let pending = null;
  const fetchView = () => (pending ||= load().then((module) => { Loaded = module[name]; return { default: Loaded }; }, (error) => { pending = null; reloadForStaleChunk(error); throw error; }));
  const Lazy = React.lazy(fetchView);
  function LazyView(props) {
    const [Ready] = React.useState(() => Loaded);
    if (Ready) return <Ready {...props} />;
    return <React.Suspense fallback={fallback}><Lazy {...props} /></React.Suspense>;
  }
  LazyView.displayName = name;
  LazyView.preload = () => fetchView().catch(() => {});
  return LazyView;
}
