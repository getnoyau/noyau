// SPDX-License-Identifier: AGPL-3.0-only
// One rule for everything that waits for the person while an agent drives the screen: the inbox and its push channels as before,
// the computer's own notification, and Noyau brought forward when nothing is answered (person-alert.js).
import { alertText, ALERT_LANGUAGES } from "./person-alert-texts.js";
import { createPersonAlert } from "./person-alert.js";

// A screen kept by a touch: only brought forward once the person has really stopped.
const KEPT_IDLE_MS = 30_000;

export function createWaitingAlerts({ screenControl, notifier, inboxNotify, nameOf, ownerIsLooking, localOrigin, isEnabled, reviewStatus = () => null, ...timing }) {
  let page = { origin: "", language: "en" };
  const alerts = createPersonAlert({ notifier, isEnabled, text: (kind, options) => alertText(kind, { ...options, language: page.language }), ...timing });
  const absolute = (url) => `${page.origin || localOrigin()}${url}`;
  const sessionOf = (sessionId) => screenControl.get(sessionId) || null;
  const isHeld = (sessionId) => () => {
    const session = sessionOf(sessionId);
    return session?.controller === "user" && ["input", "noyau"].includes(session.takenBy);
  };

  // reached false: no notification, no push and no screen showing Noyau. The agent then says it in its conversation.
  async function send(sessionId, { key, kind, detail = "", url, entry = null, isPending, ...rest }) {
    const [system, item] = await Promise.all([
      alerts.raise({ key, kind, detail, name: nameOf(sessionId), url: absolute(url), desktop: () => sessionOf(sessionId)?.driver || null, isPending, isHeld: isHeld(sessionId), onRestored: () => sessionOf(sessionId)?.disturbed(), ...rest }),
      // The page showing Noyau may be hidden behind the agent's: the alert goes to every channel.
      entry ? Promise.resolve(inboxNotify({ ...entry, url, ignoreInUse: true })).catch(() => null) : null,
    ]);
    return { reached: system.ok || system.reason === "off" || item?.devices > 0 || ownerIsLooking() };
  }

  const named = (sessionId, text) => `${nameOf(sessionId) ? `${nameOf(sessionId)}: ` : ""}${text}`;
  const screenUrl = (sessionId) => `/?session=${encodeURIComponent(sessionId)}&screen=1`;
  const isAskingEnable = (sessionId) => () => screenControl.pendingRequests().some((item) => item.sessionId === sessionId);

  return {
    // The owner's last visible Noyau page. Its address counts only from a browser of this computer: a phone's would send the
    // computer to an address where its browser may not be signed in. The language counts from any page.
    notePage({ origin, language, isThisComputer = false }) {
      if (isThisComputer && /^https?:\/\/[^\s/]+$/.test(origin || "")) page = { ...page, origin };
      if (ALERT_LANGUAGES.includes(language)) page = { ...page, language };
    },
    confirm: (sessionId, confirmation) => send(sessionId, {
      key: `confirm:${sessionId}:${confirmation.id}`, kind: confirmation.kind === "plan" ? "plan" : "confirm",
      // A plan is long: the card shows it.
      detail: confirmation.kind === "plan" ? "" : confirmation.summary || "", url: screenUrl(sessionId),
      isPending: () => screenControl.cardsOf(sessionId)?.confirmations.view()?.id === confirmation.id,
      entry: { kind: "agent", title: "Approve with one tap", body: named(sessionId, confirmation.summary || confirmation.kind), group: `agent:${sessionId}:confirm` },
    }),
    ask: (sessionId, ask, url) => send(sessionId, {
      key: `ask:${sessionId}:${ask.id}`, kind: ask.captcha ? "captcha" : "ask", detail: ask.reason, url: url || screenUrl(sessionId),
      isPending: () => sessionOf(sessionId)?.ask?.id === ask.id,
      entry: { kind: "agent", title: ask.captcha ? "Captcha to solve" : "Your turn on the screen", body: named(sessionId, ask.reason), group: `agent:${sessionId}` },
    }),
    enable: (sessionId) => send(sessionId, {
      key: `enable:${screenControl.pendingRequests().find((item) => item.sessionId === sessionId)?.id || sessionId}`, kind: "enable",
      url: `/?session=${encodeURIComponent(sessionId)}`, isPending: isAskingEnable(sessionId),
      entry: { kind: "agent", title: "An agent wants to control this computer", body: named(sessionId, "Open Noyau to allow or refuse."), group: `agent:${sessionId}:enable` },
    }),
    setup: (sessionId) => send(sessionId, {
      key: `setup:${screenControl.pendingRequests().find((item) => item.sessionId === sessionId)?.id || sessionId}`, kind: "setup",
      url: "/?view=settings&section=agents&setup=computer", isPending: isAskingEnable(sessionId),
      entry: { kind: "agent", level: "alert", title: "An agent is waiting for this computer to be set up", body: named(sessionId, "Open Noyau and finish setting up computer control, on the computer itself."), group: "computer-setup" },
    }),
    // Questions and reviews have their own inbox entry: only the agent that drives the screen adds the computer's.
    question: (sessionId, question, url) => (sessionOf(sessionId) ? send(sessionId, {
      key: `question:${question.id}`, kind: "question", detail: question.question, url, isPending: () => !question.answer && !question.withdrawn,
    }) : null),
    review: (sessionId, item, url) => (sessionOf(sessionId) ? send(sessionId, {
      key: `review:${item.id}:${item.updatedAt}`, kind: "question", detail: item.title, url, isPending: () => reviewStatus(item) === "pending",
    }) : null),
    kept: (sessionId) => {
      const session = sessionOf(sessionId);
      if (!session) return null;
      const turn = session.turn;
      return send(sessionId, {
        key: `kept:${sessionId}:${turn}`, kind: "kept", url: screenUrl(sessionId),
        isPending: () => sessionOf(sessionId)?.turn === turn && session.controller === "user",
        isHeld: () => false, typingMs: KEPT_IDLE_MS,
        entry: { kind: "agent", title: "The screen is still yours", body: named(sessionId, "Give it back in Noyau so the agent can go on."), group: `agent:${sessionId}:kept` },
      });
    },
    answered: (sessionId) => sessionOf(sessionId)?.giveBackIfTouched(),
    test: () => alerts.test(absolute("/?view=settings&section=agents")),
    failure: () => alerts.failure(),
    close: () => alerts.close(),
  };
}
