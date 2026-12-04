// SPDX-License-Identifier: AGPL-3.0-only
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import { reportClientError } from "../client-errors.js";
import React from "react";
import { Mark } from "../noyau-mark.jsx";
import { isNative } from "../native-mobile.js";
import { tr } from "../i18n.js";

export class RootBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { reportClientError(error, { boundary: "root", componentStack: info?.componentStack, version: RUNNING_VERSION }); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="login-shell nyauth">
        <div className="nyauth-stage">
          <div className="nyauth-brand"><Mark /><span>{tr("common.noyau")}</span></div>
          <section className="login-card nyauth-card">
            <h1>{tr("app.interfaceEncounteredError")}</h1>
            <p className="nyauth-lead">{String(this.state.error?.message || this.state.error)}</p>
            <div className="ny-boundary-actions">
              <button type="button" className="ghost" onClick={() => this.setState({ error: null })}>{tr("common.retry")}</button>
              {isNative && <button type="button" className="ghost" onClick={() => { this.setState({ error: null }); window.dispatchEvent(new Event("noyau:configure-native")); }}>{tr("common.connectionSettings")}</button>}
              <button type="button" className="primary" onClick={() => location.reload()}>{tr("common.reload")}</button>
            </div>
          </section>
        </div>
      </main>
    );
  }
}
