// SPDX-License-Identifier: AGPL-3.0-only
import { APP_VERSION as RUNNING_VERSION } from "../app-version.js";
import { reportClientError } from "../client-errors.js";
import React from "react";
import { NoyauLoading } from "../noyau-loader.jsx";
import { leavingMsLeft } from "../stale-chunk.js";
import { Mark } from "../noyau-mark.jsx";
import { isNative } from "../native-mobile.js";
import { tr } from "../i18n.js";
import { apiOnline } from "./api.js";

// Last resort when the shell crashes: write to the core agent over plain HTTP so it can fix the bug.
function CoreAgentRescue({ error }) {
  const [text, setText] = React.useState("");
  const [state, setState] = React.useState("idle");
  const send = async (event) => {
    event.preventDefault();
    setState("sending");
    try {
      const { sessions = [] } = await apiOnline("/api/sessions");
      const core = sessions.find((session) => session.core);
      if (!core) throw new Error("no-core");
      const report = `The Noyau web interface crashed (v${RUNNING_VERSION}): "${String(error?.message || error)}". ${error?.stack ? `Stack: ${String(error.stack).slice(0, 1500)}` : ""}`;
      const message = text.trim() ? `${text.trim()}\n\n${report}` : `${report}\nPlease find and fix the cause.`;
      await apiOnline(`/api/sessions/${encodeURIComponent(core.id)}/message`, { method: "POST", body: JSON.stringify({ text: message }) });
      setText("");
      setState("sent");
    } catch (failure) {
      setState(failure?.message === "no-core" ? "no-core" : "failed");
    }
  };
  return (
    <form className="ny-boundary-rescue" onSubmit={send}>
      <label htmlFor="ny-boundary-rescue-text">{tr("app.rescueTitle")}</label>
      <textarea id="ny-boundary-rescue-text" rows={3} value={text} onChange={(event) => setText(event.target.value)} placeholder={tr("app.rescuePlaceholder")} maxLength={4000} />
      <div className="ny-boundary-actions">
        {state === "sent" && <small role="status">{tr("app.rescueSent")}</small>}
        {state === "failed" && <small role="alert">{tr("app.rescueFailed")}</small>}
        {state === "no-core" && <small role="alert">{tr("app.rescueNoCore")}</small>}
        <button type="submit" className="primary" disabled={state === "sending"}>{state === "sending" ? tr("common.sending") : tr("app.rescueSend")}</button>
      </div>
    </form>
  );
}

export class RootBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null, isLeaving: false }; }
  static getDerivedStateFromError(error) { return { error, isLeaving: leavingMsLeft(error) > 0 }; }
  componentDidCatch(error, info) {
    const report = () => reportClientError(error, { boundary: "root", componentStack: info?.componentStack, version: RUNNING_VERSION });
    if (!this.state.isLeaving) { report(); return; }
    this.timer = setTimeout(() => { this.setState({ isLeaving: false }); report(); }, leavingMsLeft(error));
  }
  componentWillUnmount() { clearTimeout(this.timer); }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.state.isLeaving) return <NoyauLoading deferred size={36} className="lazy-view-loading" />;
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
            <CoreAgentRescue error={this.state.error} />
          </section>
        </div>
      </main>
    );
  }
}
