// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import "./api-access.css";
import "./telegram-settings.css";
import { tr, LOCALE } from "./i18n.js";
import { SettingSwitch } from "./shell/setting-switch.jsx";

const BOTFATHER_URL = "https://t.me/BotFather";
// While a link code is shown, the list refreshes until the new chat appears.
const LINK_POLL_MS = 3_000;
const ACTIVITY_LABELS = {
  "telegram.bot.connected": "telegram.activityBotConnected",
  "telegram.bot.removed": "telegram.activityBotRemoved",
  "telegram.link.code": "telegram.activityLinkCode",
  "telegram.chat.linked": "telegram.activityChatLinked",
  "telegram.chat.unlinked": "telegram.activityChatUnlinked",
  "telegram.link.failed": "telegram.activityLinkFailed",
  "telegram.message.sent": "telegram.activityMessageSent",
  "telegram.agent.started": "telegram.activityAgentStarted",
  "telegram.prompt.answered": "telegram.activityPromptAnswered",
  "telegram.file.received": "telegram.activityFileReceived",
  "telegram.voice.transcribed": "telegram.activityVoiceTranscribed",
  "telegram.file.sent": "telegram.activityFileSent",
  "telegram.webhook.enabled": "telegram.activityWebhookEnabled",
  "telegram.webhook.disabled": "telegram.activityWebhookDisabled",
};
const when = (iso) => (iso ? new Date(iso).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

function CopyButton({ text }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { setDone(false); }
  }
  return <button type="button" className="nya-ghost" onClick={copy}>{done ? tr("common.copied") : tr("common.copy")}</button>;
}

function ConnectForm({ busy, onConnect }) {
  const [token, setToken] = useState("");
  return (
    <form className="nya-form" onSubmit={(event) => { event.preventDefault(); onConnect(token, () => setToken("")); }}>
      <ol className="nytg-steps">
        <li><span>{tr("telegram.stepOpenBotFather")}</span><a className="nya-ghost" href={BOTFATHER_URL} target="_blank" rel="noopener noreferrer">{tr("telegram.openBotFather")}</a></li>
        <li><span>{tr("telegram.stepNewBot")}</span></li>
        <li><span>{tr("telegram.stepPasteToken")}</span></li>
      </ol>
      <label className="nya-field">{tr("telegram.botToken")}
        <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="123456789:AA…" autoComplete="off" spellCheck={false} required />
      </label>
      <p className="nytg-note">{tr("telegram.tokenSealedNote")}</p>
      <div className="nya-actions"><button className="nya-primary" disabled={busy || !token.trim()}>{busy ? tr("telegram.connecting") : tr("telegram.connectBot")}</button></div>
    </form>
  );
}

export default function TelegramSettings({ api }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(null);
  const [confirming, setConfirming] = useState(null);

  const load = useCallback(async () => {
    try { setStatus(await api("/api/telegram")); setError(""); } catch (failure) { setError(failure.message); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  const linkedCount = status?.chats?.length || 0;
  useEffect(() => {
    if (!code) return undefined;
    const timer = setInterval(load, LINK_POLL_MS);
    return () => clearInterval(timer);
  }, [code, load]);
  // The new chat appeared: the code was used and is gone.
  useEffect(() => { if (code && linkedCount > code.chatsBefore) setCode(null); }, [code, linkedCount]);

  async function run(work) {
    setBusy(true); setError("");
    try { const next = await work(); if (next) setStatus(next); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  const connect = (token, clear) => run(async () => { const next = await api("/api/telegram/bot", { method: "PUT", body: JSON.stringify({ token: token.trim() }) }); clear(); return next; });
  const createCode = () => run(async () => { const created = await api("/api/telegram/link-code", { method: "POST" }); setCode({ ...created, chatsBefore: linkedCount }); });
  function confirmThen(id, work) {
    if (confirming !== id) { setConfirming(id); return; }
    setConfirming(null);
    void run(work);
  }
  const removeBot = () => confirmThen("bot", async () => { setCode(null); return api("/api/telegram/bot", { method: "DELETE" }); });
  const unlink = (chatId) => confirmThen(chatId, () => api(`/api/telegram/chats/${encodeURIComponent(chatId)}`, { method: "DELETE" }));
  const setWebhook = (enabled) => run(() => api("/api/telegram/webhook", { method: "PUT", body: JSON.stringify({ enabled }) }));

  const head = (
    <header className="nya-head">
      <div>
        <strong>Telegram</strong>
        <small>{tr("telegram.intro")}</small>
      </div>
    </header>
  );

  if (!status) {
    return <section className="panel nya nytg">{head}{error ? <p className="nya-error" role="alert">{error}</p> : <div className="nytg-skeleton" aria-busy="true" aria-label={tr("common.loading")} />}</section>;
  }

  if (!status.configured) {
    return (
      <section className="panel nya nytg">
        {head}
        {error && <p className="nya-error" role="alert">{error}</p>}
        {status.allowed === false ? <p className="nya-empty">{tr("telegram.notAllowed")}</p> : <ConnectForm busy={busy} onConnect={connect} />}
      </section>
    );
  }

  const bot = status.bot || {};
  const state = status.error ? "error" : status.running ? "ok" : "idle";
  return (
    <section className="panel nya nytg">
      {head}
      {error && <p className="nya-error" role="alert">{error}</p>}

      <article className="nya-token nytg-bot">
        <span className="nytg-avatar" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M21 4 3 11l6 2 2 6 3-4 5 4 2-15ZM9 13l8-6" /></svg></span>
        <div className="nya-token-main">
          <strong>{bot.username ? `@${bot.username}` : bot.name}<span className={`nya-pill nytg-state ${state}`}>{state === "error" ? tr("telegram.stateError") : state === "ok" ? (status.mode === "webhook" ? tr("telegram.stateWebhook") : tr("telegram.statePolling")) : tr("telegram.stateStopped")}</span></strong>
          <small>{status.error || (status.lastPollAt ? tr("telegram.lastChecked", when(status.lastPollAt)) : tr("telegram.botReady"))}</small>
        </div>
        <div className="nytg-row-actions">
          {bot.link && <a className="nya-ghost" href={bot.link} target="_blank" rel="noopener noreferrer">{tr("telegram.openInTelegram")}</a>}
          <button type="button" className={confirming === "bot" ? "nya-danger confirm" : "nya-danger"} onClick={removeBot} onBlur={() => setConfirming(null)} disabled={busy}>{confirming === "bot" ? tr("telegram.confirmRemoveBot") : tr("telegram.removeBot")}</button>
        </div>
      </article>

      <div className="nytg-block">
        <div className="nytg-block-head">
          <div><b>{tr("telegram.linkedAccounts")}</b><small>{tr("telegram.linkedAccountsHelp")}</small></div>
          {!code && <button type="button" className="nya-primary" onClick={createCode} disabled={busy}>{tr("telegram.linkAccount")}</button>}
        </div>
        {code && (
          <div className="nya-reveal nytg-code" role="status">
            <p>{tr("telegram.sendCodeToBot", bot.username ? `@${bot.username}` : "the bot")}</p>
            <div className="nya-code nya-secret"><code>{code.code}</code><CopyButton text={code.code} /></div>
            <div className="nya-actions">
              <button type="button" className="nya-ghost" onClick={() => setCode(null)}>{tr("common.cancel")}</button>
              {code.link && <a className="nya-primary" href={code.link} target="_blank" rel="noopener noreferrer">{tr("telegram.openLink")}</a>}
            </div>
          </div>
        )}
        <div className="nya-list">
          {linkedCount === 0 && !code && <p className="nya-empty">{tr("telegram.noLinkedAccount")}</p>}
          {status.chats.map((chat) => (
            <article key={chat.id} className="nya-token">
              <div className="nya-token-main">
                <strong>{chat.name || chat.username || chat.id}{chat.username && chat.name ? <span className="nytg-handle">@{chat.username}</span> : null}</strong>
                <small>{tr("telegram.linkedOn", when(chat.linkedAt))}</small>
              </div>
              <button type="button" className={confirming === chat.id ? "nya-danger confirm" : "nya-danger"} onClick={() => unlink(chat.id)} onBlur={() => setConfirming(null)} disabled={busy}>{confirming === chat.id ? tr("telegram.confirmUnlink") : tr("telegram.unlink")}</button>
            </article>
          ))}
        </div>
      </div>

      <article className="nya-token nytg-mode">
        <div className="nya-token-main">
          <strong>{tr("telegram.webhookTitle")}</strong>
          <small>{status.webhookAvailable ? tr("telegram.webhookHelp") : tr("telegram.webhookUnavailable")}</small>
        </div>
        <SettingSwitch checked={status.mode === "webhook"} disabled={busy || (!status.webhookAvailable && status.mode !== "webhook")} onChange={setWebhook} label={tr("telegram.webhookTitle")} />
      </article>

      <details className="nya-howto">
        <summary>{tr("telegram.commandsTitle")}</summary>
        <ul className="nytg-commands">
          {[["/agents", "telegram.commandAgents"], ["/use name", "telegram.commandUse"], ["/new project: task", "telegram.commandNew"], ["/projects", "telegram.commandProjects"]].map(([command, help]) => <li key={command}><code>{command}</code><span>{tr(help)}</span></li>)}
        </ul>
        <p className="nytg-note">{tr("telegram.commandsNote")}</p>
      </details>

      {status.activity?.length > 0 && (
        <details className="nya-howto">
          <summary>{tr("telegram.recentActivity")}</summary>
          <ul className="nytg-activity">
            {status.activity.map((item, index) => <li key={`${item.at}-${index}`}><span>{tr(ACTIVITY_LABELS[item.action] || item.action)}</span><time dateTime={item.at}>{when(item.at)}</time></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}
