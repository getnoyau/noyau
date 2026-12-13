// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { LOCALE, tr } from "./i18n.js";
import "./google-approvals.css";

const ACTIONS = {
  gmail_send: "google.approval.sendEmail",
  calendar_create: "google.approval.createEvent",
  calendar_update: "google.approval.updateEvent",
  drive_upload: "google.approval.uploadFile",
};
const FIELDS = { to: "google.field.to", cc: "google.field.cc", bcc: "google.field.bcc", subject: "google.field.subject", body: "google.field.message", attachments: "google.field.attachments", draftId: "google.field.draft", calendarId: "google.field.calendar", description: "google.field.details", summary: "google.field.title", start: "google.field.start", end: "google.field.end", location: "google.field.location", attendees: "google.field.guests", eventId: "google.field.event", name: "google.field.file", mimeType: "google.field.type", size: "google.field.size", folderId: "google.field.folder" };

// Event times as the member reads them; anything that is not an ISO date stays as the agent wrote it.
const eventTime = (value) => {
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00`) : /^\d{4}-\d{2}-\d{2}T/.test(text) ? new Date(text) : null;
  if (!date || Number.isNaN(date.getTime())) return text;
  return text.length === 10 ? date.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" })
    : date.toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
const shown = (key, value) => (key === "size" ? size(value) : key === "start" || key === "end" ? eventTime(value) : String(value));
const size = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);

// "Writer wants to send an email" and the fields the member checks before approving.
export function describeApproval(approval) {
  const agent = approval.agent?.name || tr("google.approval.anAgent");
  const fields = Object.entries(approval.preview || {})
    .filter(([key, value]) => FIELDS[key] && value !== undefined && value !== null && value !== "")
    .map(([key, value]) => ({ key, label: tr(FIELDS[key]), value: shown(key, value) }));
  if (approval.preview?.notify) fields.push({ key: "notify", label: tr("google.field.invites"), value: tr("google.approval.guestsEmailed") });
  return { title: tr(ACTIONS[approval.tool] || "google.approval.runAction", agent), fields };
}

const APPROVALS_REFRESH_MS = 15_000;

// The member's pending Google actions (one agent's when sessionId is given), polled while visible.
export function useGoogleApprovals(api, sessionId = null, { enabled = true } = {}) {
  const [approvals, setApprovals] = useState([]);
  const [deciding, setDeciding] = useState("");
  const [error, setError] = useState("");
  const query = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
  const load = useCallback(() => api(`/api/google/approvals${query}`).then((data) => setApprovals(data?.approvals || [])).catch(() => {}), [api, query]);
  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, APPROVALS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, enabled]);
  const decide = async (approval, approve) => {
    setDeciding(approval.id);
    setError("");
    try {
      const { approval: next } = await api(`/api/google/approvals/${encodeURIComponent(approval.id)}/${approve ? "approve" : "deny"}`, { method: "POST", body: "{}" });
      setApprovals((list) => list.map((item) => (item.id === next.id ? next : item)));
      if (next.status === "failed") setError(next.error || tr("google.approval.failed"));
    } catch (failure) { setError(failure.message); } finally { setDeciding(""); }
  };
  return { pending: approvals.filter((approval) => approval.status === "pending"), decide, deciding, error };
}

const FOLDED_LINES = 6;
const FOLDED_CHARS = 240;

// A long value starts folded and says so: nothing that will be sent stays out of sight unannounced.
function ApprovalValue({ value }) {
  const [open, setOpen] = useState(false);
  const long = value.length > FOLDED_CHARS || value.split("\n").length > FOLDED_LINES;
  if (!long) return value;
  return <>
    <div className={`google-approval-text${open ? "" : " folded"}`}>{value}</div>
    <button type="button" className="google-approval-more" aria-expanded={open} onClick={() => setOpen((shownAll) => !shownAll)}>{open ? tr("nav.showLess") : tr("projects.showAll")}</button>
  </>;
}

export function GoogleApprovalFields({ approval }) {
  const { fields } = describeApproval(approval);
  return <dl className="google-approval-fields">{fields.map((field) => <div key={field.key}><dt>{field.label}</dt><dd><ApprovalValue value={field.value} /></dd></div>)}</dl>;
}

// In the conversation: what the agent asks to do on the member's Google account, with Deny / Approve.
export function GoogleApprovalCard({ approval, deciding, error, onDecide }) {
  const { title } = describeApproval(approval);
  const busy = deciding === approval.id;
  return (
    <section className="agent-chat-secret-card google-approval-card" aria-label={title}>
      <div className="agent-chat-secret-head">
        <span className="agent-chat-secret-title"><AppIcon name="cloud" size={15} /><strong>{title}</strong></span>
        <span className="agent-chat-secret-badge">{tr("google.approval.badge")}</span>
      </div>
      <GoogleApprovalFields approval={approval} />
      <div className="agent-chat-secret-row google-approval-actions">
        <button type="button" className="ghost agent-chat-secret-decline" disabled={busy} onClick={() => onDecide(approval, false)}>{tr("google.deny")}</button>
        <button type="button" className="primary agent-chat-secret-save" disabled={busy} onClick={() => onDecide(approval, true)}>{busy ? tr("common.working") : tr("common.approve")}</button>
      </div>
      {error && <p className="agent-chat-secret-error" role="alert">{error}</p>}
    </section>
  );
}
