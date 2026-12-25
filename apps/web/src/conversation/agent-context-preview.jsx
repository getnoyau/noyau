// SPDX-License-Identifier: AGPL-3.0-only
// What the agent reads: the exact text of its next launch, compaction or engine switch, with the size of each part.
import React, { useEffect, useState } from "react";
import "./agent-context-preview.css";
import { LOCALE, tr } from "../i18n.js";
import { writeClipboard } from "../copy-text.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Modal } from "../ui/modal.jsx";
import { Segmented } from "../ui/segmented.jsx";
import { Skeleton } from "../ui/skeleton.jsx";

const tokens = (count) => tr("memoryPreview.tokens", Number(count || 0).toLocaleString(LOCALE));
const HINTS = { launch: () => tr("memoryPreview.launchHint"), refresh: () => tr("memoryPreview.refreshHint"), handover: () => tr("memoryPreview.handoverHint") };

function useAnswer(api, url) {
  const [answer, setAnswer] = useState({ url: "", data: null, error: "" });
  useEffect(() => {
    let isActive = true;
    api(url).then((data) => { if (isActive) setAnswer({ url, data, error: "" }); }, (reason) => { if (isActive) setAnswer({ url, data: null, error: reason.message }); });
    return () => { isActive = false; };
  }, [api, url]);
  return answer.url === url ? answer : { data: null, error: "" };
}

function CopyButton({ text }) {
  const [isCopied, setIsCopied] = useState(false);
  return <Button size="sm" variant="ghost" onClick={async () => { if (await writeClipboard(text)) { setIsCopied(true); setTimeout(() => setIsCopied(false), 2000); } }}>{isCopied ? tr("common.copied") : tr("common.copy")}</Button>;
}

export function AgentContextPreview({ session, api }) {
  const [moment, setMoment] = useState("launch");
  const { data, error } = useAnswer(api, `/api/sessions/${encodeURIComponent(session.id)}/memory-preview?moment=${moment}`);
  return (
    <div className="nycp">
      <Segmented label={tr("memoryPreview.moment")} value={moment} onChange={setMoment} options={[{ value: "launch", label: tr("memoryPreview.launch") }, { value: "refresh", label: tr("memoryPreview.refresh") }, { value: "handover", label: tr("memoryPreview.handover") }]} />
      <p className="nycp-hint">{HINTS[moment]()}</p>
      {error && <Banner tone="error">{error}</Banner>}
      {!data && !error && <Skeleton kind="list" count={4} />}
      {data && !data.text && <p className="nycp-hint">{tr("memoryPreview.nothing")}</p>}
      {data?.text && <>
        <div className="nycp-total"><strong>{tokens(data.tokens)}</strong><CopyButton text={data.text} /></div>
        <div className="nycp-parts">
          {data.parts.map((part) => <details key={part.title}><summary><span>{part.title}</span><small>{tokens(part.tokens)}</small></summary><pre>{part.text}</pre></details>)}
          {data.aroundTokens > 0 && <div className="nycp-around"><span>{tr("memoryPreview.around")}</span><small>{tokens(data.aroundTokens)}</small></div>}
        </div>
      </>}
    </div>
  );
}

// Opened from the switch card: the text the new engine was given, then the messages it was only told about.
export function HandoverContentModal({ sessionId, packetId, api, onClose }) {
  const { data, error } = useAnswer(api, `/api/sessions/${encodeURIComponent(sessionId)}/handovers/${encodeURIComponent(packetId)}`);
  return (
    <Modal onClose={onClose} size="lg" phone="full" title={tr("switch.contentTitle")} description={tr("switch.contentHint")}>
      <div className="nycp">
        {error && <Banner tone="error">{error}</Banner>}
        {!data && !error && <Skeleton kind="list" count={4} />}
        {data && <>
          <div className="nycp-total"><strong>{tr("switch.passedOn")} · {tokens(data.tokens)}</strong><CopyButton text={data.prompt} /></div>
          <pre className="nycp-text">{data.prompt}</pre>
          {data.omitted.length > 0 && <>
            <div className="nycp-total"><strong>{tr("switch.leftOut", data.omitted.length)}</strong></div>
            <div className="nycp-parts">{data.omitted.map((message) => <details key={message.n}><summary><span>{message.text.replace(/\s+/g, " ").slice(0, 160)}</span><small>{message.direction === "in" ? message.from || tr("switch.you") : tr("switch.agent")}</small></summary><pre>{message.text}</pre></details>)}</div>
          </>}
        </>}
      </div>
    </Modal>
  );
}
