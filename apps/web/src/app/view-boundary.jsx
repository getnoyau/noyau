// SPDX-License-Identifier: AGPL-3.0-only
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import { reportClientError } from "../client-errors.js";
import React, { useLayoutEffect, useRef } from "react";
import { tr } from "../i18n.js";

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

// Un ecran qui plante ne doit pas laisser une page noire: on affiche l'erreur et un retour possible.
export class ViewBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    reportClientError(error, { boundary: "view", componentStack: info?.componentStack, view: String(this.props.viewKey || "").split(":")[0], version: RUNNING_VERSION });
  }

  componentDidUpdate(previous) {
    if (previous.viewKey !== this.props.viewKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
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
