// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { messageTime, messageTimeFull, messageTimeIso } from "../../../../packages/shared/message-time.js";
import { AppIcon } from "../app-icon.jsx";
import { Button } from "../ui/button.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { LOCALE, tr } from "../i18n.js";
import { usePersona } from "../use-persona.js";
import { HandoverContentModal } from "./agent-context-preview.jsx";
import { engineLabel } from "./conversation-cache.js";
import "./engine-switch-card.css";

const VENDORS = { claude: "Anthropic", "claude-design": "Anthropic", codex: "OpenAI", antigravity: "Google", gemini: "Google" };
const engineOf = (id) => String(id || "").split(":")[0];

export const tokenCount = (tokens) => new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: tokens >= 10_000 ? 0 : 1 }).format(tokens);

// What a tile shows: account switches name the account, engine switches the engine.
export function switchTiles(event) {
  const kind = event.kind;
  if (kind === "account" || (kind === "switch" && engineOf(event.from) === engineOf(event.to))) {
    const engine = engineOf(event.engine || event.to);
    const model = event.model || event.toModel || event.fromModel || null;
    const fromId = kind === "account" ? event.from : event.fromAccount;
    const toId = kind === "account" ? event.to : event.toAccount;
    return {
      account: true,
      from: { engine, title: event.fromName || (fromId ? tr("switch.previousAccount") : tr("switch.mainAccount")), model: event.fromModel || model },
      to: { engine, title: event.toName || (toId ? tr("switch.otherAccount") : tr("switch.mainAccount")), model: event.toModel || model },
    };
  }
  return {
    account: false,
    from: { engine: engineOf(event.from), title: engineLabel(event.from), model: event.fromModel || null },
    to: { engine: engineOf(event.to), title: engineLabel(event.to), model: event.toModel || null },
  };
}

function Tile({ tile, dim, technical, account }) {
  const vendor = VENDORS[tile.engine];
  // Plain profiles read the engine and its maker; developers also get the model id.
  const sub = [account ? engineLabel(tile.engine) : null, technical ? tile.model : null, account ? null : vendor].filter(Boolean);
  return (
    <div className={`nysc-tile${dim ? " is-from" : " is-to"}`}>
      <span className="nysc-logo" aria-hidden="true">{hasEngineLogo(tile.engine) ? <EngineLogo id={tile.engine} size={18}/> : <AppIcon name="robot" size={16}/>}</span>
      <span className="nysc-tile-text">
        <b title={tile.title}>{tile.title}</b>
        {sub.length > 0 && <small className={technical ? "is-mono" : undefined}>{sub.join(" · ")}</small>}
      </span>
    </div>
  );
}

// What travelled with the switch, with a check, or a warning when the new agent starts blind.
function Carried({ event, account, technical }) {
  if (account) return <p className="nysc-carried"><AppIcon name="check" size={14}/>{tr("switch.sameConversation")}</p>;
  if (event.carried === "none") return <p className="nysc-carried is-warning"><AppIcon name="alert" size={14}/>{tr("switch.noHistory")}</p>;
  if (!event.carried) return null;
  const tokens = Number(event.contextTokens);
  const { packet } = event;
  // Say what really travelled: messages left out stay readable by the agent, and by the person from the button below.
  if (packet?.omitted > 0) return <p className="nysc-carried"><AppIcon name="check" size={14}/>{technical && tokens > 0 ? tr("switch.partCarriedTokens", packet.included, packet.omitted, tokenCount(tokens)) : tr("switch.partCarried", packet.included, packet.omitted)}</p>;
  const summary = event.carried === "summary";
  const text = technical && tokens > 0
    ? tr(summary ? "switch.summaryCarriedTokens" : "switch.historyCarriedTokens", tokenCount(tokens))
    : tr(summary ? "switch.summaryCarried" : "switch.historyCarried");
  return <p className="nysc-carried"><AppIcon name="check" size={14}/>{text}</p>;
}

function explanation(event, tiles) {
  const quota = event.reason === "quota" || event.kind === "account";
  if (tiles.account) return tr(quota ? "switch.accountQuotaExplained" : "switch.accountExplained", tiles.from.title, tiles.to.title);
  if (quota) return tr(event.carried === "none" ? "switch.quotaExplainedBlind" : "switch.quotaExplained", tiles.from.title, tiles.to.title);
  return tr("switch.manualExplained", tiles.to.title);
}

function Header({ label, tone, at }) {
  return (
    <header className="nysc-head">
      <span className={`nysc-pill is-${tone}`}><AppIcon name={tone === "quota" ? "lock" : "swap"} size={12}/>{label}</span>
      {at ? <time dateTime={messageTimeIso(at)} title={messageTimeFull(at, LOCALE)}>{messageTime(at, LOCALE)}</time> : null}
    </header>
  );
}

function Route({ from, to, technical, account }) {
  return (
    <div className="nysc-route">
      <Tile tile={from} dim technical={technical} account={account}/>
      <span className="nysc-arrow" role="img" aria-label={tr("switch.to")}><AppIcon name="chevron" size={14}/></span>
      <Tile tile={to} technical={technical} account={account}/>
    </div>
  );
}

// A switch already made: automatic on quota, or asked from the composer or the agent menu.
export function EngineSwitchCard({ event, at, chatId, sessionId = "", api = null }) {
  const [isOpen, setIsOpen] = useState(false);
  const { technical } = usePersona();
  const tiles = switchTiles(event);
  const quota = event.reason === "quota" || event.kind === "account";
  const label = quota ? tr("switch.automatic") : tr(tiles.account ? "switch.accountChanged" : "switch.engineChanged");
  return (
    <section className={`nysc-card${quota ? " is-quota" : ""}`} role="group" aria-label={label} data-chat-id={chatId}>
      <Header label={label} tone={quota ? "quota" : "manual"} at={at}/>
      <Route from={tiles.from} to={tiles.to} technical={technical} account={tiles.account}/>
      <Carried event={event} account={tiles.account && event.kind === "account"} technical={technical}/>
      <p className="nysc-note">{explanation(event, tiles)}</p>
      {event.packet && api && <div className="nysc-actions"><Button size="sm" onClick={() => setIsOpen(true)}>{tr("switch.viewContent")}</Button></div>}
      {isOpen && <HandoverContentModal sessionId={sessionId} packetId={event.packet.id} api={api} onClose={() => setIsOpen(false)}/>}
    </section>
  );
}

// Quota reached and the switch is the user's call: the same route, with the proposed target and its buttons.
export function QuotaSwitchProposal({ session, detail, alternatives = [], fallback, accountSwitch, onMigrate, onSwitchAccount }) {
  const { technical } = usePersona();
  const engine = engineOf(session.assistant);
  const current = { engine, title: engineLabel(engine), model: session.model || null };
  const target = alternatives.length
    ? { engine: engineOf(alternatives[0]), title: engineLabel(alternatives[0]), model: null }
    : fallback?.available ? { engine, title: tr("switch.otherAccount"), model: session.model || null } : null;
  const account = !alternatives.length && Boolean(target);
  const note = fallback?.available && !alternatives.length
    ? tr(fallback.autoSwitch ? "conversation.anotherClaudeAccountHasQuotaAvailable" : "conversation.anotherClaudeAccountHasQuota")
    : target ? tr("switch.proposalExplained") : tr("conversation.checkOtherEnginesAgentMenu");
  return (
    <section className="nysc-card is-quota is-proposal" role="alert" aria-label={tr("conversation.quotaLimitReached")}>
      <Header label={tr("conversation.quotaLimitReached")} tone="quota"/>
      {target && <Route from={current} to={target} technical={technical} account={account}/>}
      {detail && <p className="nysc-detail">{detail}</p>}
      <p className="nysc-note">{note}</p>
      {target && (
        <div className="nysc-actions">
          {alternatives.map((id, index) => (
            <button type="button" key={id} className={index ? "ghost nysc-button" : "primary nysc-button"} onClick={() => onMigrate?.(id)}>{tr("common.switch2", engineLabel(id))}</button>
          ))}
          {fallback?.available && (
            <button type="button" className={alternatives.length ? "ghost nysc-button" : "primary nysc-button"} disabled={accountSwitch?.busy} onClick={onSwitchAccount}>
              {accountSwitch?.busy ? tr("common.switching") : tr("conversation.switchOtherAccount")}
            </button>
          )}
        </div>
      )}
      {accountSwitch?.error && <small className="nysc-error" role="alert">{accountSwitch.error}</small>}
    </section>
  );
}
