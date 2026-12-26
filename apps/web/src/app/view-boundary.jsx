// SPDX-License-Identifier: AGPL-3.0-only
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import { reportClientError } from "../client-errors.js";
import React, { useLayoutEffect, useRef } from "react";
import { tr } from "../i18n.js";
import { NoyauLoading } from "../noyau-loader.jsx";
import { leavingMsLeft } from "../stale-chunk.js";

// A newly opened view starts at its top. The document scroll belongs to the previous view: kept, it paints the new one
// shifted up until its height drops (skeleton, shorter list) and the browser clamps it, the jump seen when opening a page.
// Rendered before the view so this runs ahead of the view's own layout effects (a view may still scroll itself).
export function ViewScrollReset({ viewKey }) {
  const previous = useRef(viewKey);
  useLayoutEffect(() => {
    if (previous.current === viewKey) return;
    previous.current = viewKey;
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
  }, [viewKey]);
  return null;
}

// Reloads (live UI update, app resume) rebuild the page progressively: a restored scroll would land on a half-built view.
if (typeof history !== "undefined" && "scrollRestoration" in history) history.scrollRestoration = "manual";

// A crashing screen must not leave a black page: show the error and a way back.
export class ViewBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, isLeaving: false };
  }

  static getDerivedStateFromError(error) {
    return { error, isLeaving: leavingMsLeft(error) > 0 };
  }

  componentDidCatch(error, info) {
    const report = () => reportClientError(error, { boundary: "view", componentStack: info?.componentStack, view: String(this.props.viewKey || "").split(":")[0], version: RUNNING_VERSION });
    if (!this.state.isLeaving) { report(); return; }
    this.timer = setTimeout(() => { this.setState({ isLeaving: false }); report(); }, leavingMsLeft(error));
  }

  componentDidUpdate(previous) {
    if (previous.viewKey === this.props.viewKey || !this.state.error) return;
    clearTimeout(this.timer);
    this.setState({ error: null, isLeaving: false });
  }

  componentWillUnmount() { clearTimeout(this.timer); }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.state.isLeaving) return <NoyauLoading deferred size={36} className="lazy-view-loading" />;
    return (
      <div className="page">
        <section className="panel view-error">
          <strong>{tr("app.screenCrashed")}</strong>
          <p>{String(this.state.error?.message || this.state.error)}</p>
          <div className="ny-boundary-actions">
            {this.props.onTerminal && (
              <button className="primary" onClick={() => { this.setState({ error: null }); this.props.onTerminal(); }}>
                {tr("app.switchTerminalView")}
              </button>
            )}
            <button className="ghost" onClick={() => this.setState({ error: null })}>{tr("common.retry")}</button>
            <button className={this.props.onTerminal ? "ghost" : "primary"} onClick={() => location.reload()}>{tr("common.reload")}</button>
          </div>
        </section>
      </div>
    );
  }
}
