// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { apiEventStream } from "../app/api.js";
import { browserKind } from "./user-chrome.js";

const RECONNECT_DELAY_MS = 2000;
const MAX_LIVE_STEPS = 30;
const MAX_PIXEL_RATIO = 2;
// Without a stream frame for this long, ask for a still one: a static page or a slow relay never leaves "Loading" forever.
const STILL_FRAME_AFTER_MS = 4000;
// The agent opens its browser, or borrows a Chrome tab, whenever it needs one: a pane already on screen looks for it.
const DISCOVER_MS = 3000;
// No picture from the user's Chrome after this long: the pane says so instead of "connecting" forever.
export const CHROME_PATIENCE_MS = 10_000;
// What Chrome reports when no live picture will come: an older frame would pass for a live one.
export const REMOTE_WITHOUT_PICTURE = new Set(["hidden", "canceled", "unavailable", "needs-permission"]);

// The widest frame this screen can use: a phone asks for smaller, faster frames.
function streamQuery() {
  if (typeof window === "undefined") return "";
  const widthPx = Math.round(Math.max(window.innerWidth, window.innerHeight) * Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  return `?maxWidth=${widthPx}`;
}

const frameOf = (payload) => ({ src: `data:image/jpeg;base64,${payload.data}`, widthPx: payload.widthPx, heightPx: payload.heightPx });

// The mission browser of one agent: its server state, the live frames and the user's commands.
// path "/browser/handover": the same live view of a page opened in the user's own Chrome.
const TAP_NOTE_MS = 8000;
const MAC_NOTES = { consent: "screenControl.macDialog", "consent-password": "screenControl.macPassword", "consent-later": "screenControl.macLater", "consent-busy": "screenControl.macBusy" };
export function useMissionBrowser({ api, sessionId, path = "/browser" }) {
  const base = `/api/sessions/${encodeURIComponent(sessionId)}${path}`;
  const [chrome, setChrome] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [state, setState] = useState(null);
  const [frame, setFrame] = useState(null);
  const [steps, setSteps] = useState([]);
  const [recordings, setRecordings] = useState([]);
  const [error, setError] = useState(null);
  // A refusal told where the person tapped, not in the bar under the screen.
  const [tapNote, setTapNote] = useState("");
  const [isUnavailable, setIsUnavailable] = useState(false);
  // The browser closed while the agent was waiting on the user: say so rather than offer a blank new one.
  const [closedDuringAsk, setClosedDuringAsk] = useState(false);
  const streamRef = useRef(null);
  const askRef = useRef(null);
  const lastFrameAtRef = useRef(0);
  const [kind, setKind] = useState("none");
  const kindRef = useRef("none");
  // Raised by the user's own open and close: a look-up that started before them is out of date.
  const epochRef = useRef(0);
  // Clicks, keys and text reach the page in the order the user made them.
  const queueRef = useRef(Promise.resolve());

  const showKind = useCallback((next) => {
    if (kindRef.current === next) return;
    kindRef.current = next;
    setKind(next);
    setFrame(null);
    setSteps([]);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api(base);
      showKind(browserKind(data));
      setIsOpen(Boolean(data?.open));
      if (data?.state) setState(data.state);
      setRecordings(data?.recordings || []);
      setChrome(data?.chrome || null);
      setError(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsLoading(false);
    }
  }, [api, base, showKind]);

  // Back from another app or a sleeping phone: the stream may be dead without an error, so start it over.
  const [wakeCount, setWakeCount] = useState(0);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      setWakeCount((count) => count + 1);
      refresh();
    };
    document.addEventListener("visibilitychange", wake);
    return () => document.removeEventListener("visibilitychange", wake);
  }, [refresh]);
  const isLent = kind.startsWith("lent:");
  useEffect(() => {
    if (path !== "/browser" || isLoading || isLent) return undefined;
    let isActive = true;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const epoch = epochRef.current;
      api(base).then((data) => {
        if (!isActive || epoch !== epochRef.current || !data?.open || browserKind(data) === kindRef.current) return;
        showKind(browserKind(data));
        setClosedDuringAsk(false);
        setState(data.state);
        setIsOpen(true);
      }).catch(() => {});
    }, DISCOVER_MS);
    return () => { isActive = false; clearInterval(timer); };
  }, [api, base, path, isLoading, isLent, showKind]);
  useEffect(() => { askRef.current = state?.ask || null; }, [state?.ask]);

  const markClosed = useCallback((hadAsk = Boolean(askRef.current)) => {
    if (hadAsk) setClosedDuringAsk(true);
    setIsOpen(false);
    showKind("none");
  }, [showKind]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let isActive = true;
    const timer = setInterval(() => {
      if (Date.now() - lastFrameAtRef.current < STILL_FRAME_AFTER_MS) return;
      lastFrameAtRef.current = Date.now();
      api(`${base}/frame${streamQuery()}`).then((payload) => { if (isActive && payload?.data) setFrame(frameOf(payload)); }).catch((failure) => { if (isActive && failure.status === 404 && /not open/i.test(failure.message || "")) markClosed(); });
    }, 1000);
    lastFrameAtRef.current = Date.now();
    return () => { isActive = false; clearInterval(timer); };
  }, [api, base, isOpen, markClosed]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const controller = new AbortController();
    streamRef.current = controller;
    let timer = null;
    const connect = () => {
      apiEventStream(`${base}/stream${streamQuery()}`, {
        signal: controller.signal,
        onEvent: (event, payload) => {
          if (event === "frame") { lastFrameAtRef.current = Date.now(); setFrame(frameOf(payload)); }
          else if (event === "state") {
            setState(payload);
            if (payload?.isScreenLocked || (payload?.lent && REMOTE_WITHOUT_PICTURE.has(payload.remote))) setFrame(null);
          }
          else if (event === "step") setSteps((previous) => [...previous.slice(1 - MAX_LIVE_STEPS), payload]);
          else if (event === "recording") setRecordings((previous) => [payload, ...previous.filter((item) => item.id !== payload.id)]);
          else if (event === "closed") markClosed(Boolean(payload?.hadAsk || askRef.current));
        },
      })
        .then(() => { if (!controller.signal.aborted) timer = setTimeout(connect, RECONNECT_DELAY_MS); })
        .catch((failure) => {
          if (controller.signal.aborted) return;
          if (failure.status === 404) markClosed();
          else timer = setTimeout(connect, RECONNECT_DELAY_MS);
        });
    };
    connect();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [base, isOpen, kind, markClosed, wakeCount]);

  const call = useCallback(async (path, body, method = "POST") => {
    try {
      const result = await api(`${base}${path}`, { method, body: body ? JSON.stringify(body) : undefined });
      setError(null);
      setTapNote("");
      return result;
    } catch (failure) {
      if (MAC_NOTES[failure.body?.code]) setTapNote(tr(MAC_NOTES[failure.body.code]));
      else if (failure.status === 503) setIsUnavailable(true);
      else setError(failure.message);
      return null;
    }
  }, [api, base]);

  const open = useCallback(async ({ url, viewport } = {}) => {
    epochRef.current += 1;
    const opened = await call("/open", { viewport });
    if (!opened) return;
    epochRef.current += 1;
    showKind(browserKind({ open: true, state: opened }));
    setClosedDuringAsk(false);
    setState(opened);
    setIsOpen(true);
    if (url) {
      const taken = opened.controller === "user" ? opened : await call("/control", { controller: "user" });
      if (taken) await call("/action", { type: "navigate", url });
    }
  }, [call, showKind]);

  const navigate = useCallback(async (url) => {
    if (!isOpen) return open({ url });
    if (state?.controller !== "user" && !(await call("/control", { controller: "user" }))) return null;
    return call("/action", { type: "navigate", url });
  }, [call, isOpen, open, state?.controller]);

  const act = useCallback((action) => {
    const next = queueRef.current.then(() => call("/action", action));
    queueRef.current = next.catch(() => null);
    return next;
  }, [call]);

  useEffect(() => {
    if (!tapNote) return undefined;
    const timer = setTimeout(() => setTapNote(""), TAP_NOTE_MS);
    return () => clearTimeout(timer);
  }, [tapNote]);

  const setController = useCallback((controller, note) => call("/control", { controller, ...(note ? { note } : {}) }).then((next) => { if (next) setState(next); return next; }), [call]);

  return {
    isOpen,
    isLoading,
    chrome,
    isUnavailable,
    closedDuringAsk,
    state,
    frame,
    steps,
    recordings,
    error,
    refresh,
    clearError: () => setError(null),
    tapNote,
    open,
    navigate,
    act,
    setController,
    fillSecret: (draft) => call("/fill-secret", draft),
    draftPassword: () => call("/vault-draft/password", null, "GET"),
    showInChrome: () => call("/focus", {}),
    discardDraft: () => call("/vault-draft", null, "DELETE").then((next) => { if (next) setState(next); return next; }),
    // The vault token rides in a header, like the Vault view; a 423 means the vault locked meanwhile.
    saveToVault: (entry, vaultToken) => api(`${base}/vault`, { method: "POST", headers: { "X-Noyau-Vault": vaultToken || "" }, body: JSON.stringify(entry) }),
    setViewport: (viewport) => call("/viewport", { viewport }),
    annotate: (annotation) => call("/annotations", annotation),
    startRecording: (title) => call("/recordings", { title }),
    stopRecording: () => call("/recordings/stop", {}),
    readRecording: (id) => call(`/recordings/${encodeURIComponent(id)}`, null, "GET"),
    close: () => { epochRef.current += 1; return call("", null, "DELETE").then(() => { epochRef.current += 1; setIsOpen(false); showKind("none"); }); },
    recordingUrl: (id, kind, index) => `${base}/recordings/${encodeURIComponent(id)}/${kind === "video" ? "video" : `frames/${index}`}`,
  };
}
