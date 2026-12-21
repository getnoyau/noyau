// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 1500;
const ACTIVE = new Set(["starting", "waiting", "retrying"]);

/**
 * Guided sign-in of one engine account: start, follow, answer, cancel. `base` is the API address of the account.
 * `reported` is the sign-in the account list already knows about. `isEager` shows "starting" before the first answer.
 * `keepChrome` asks for the ordinary Claude sign-in, the one Claude in Chrome accepts.
 * Answers about a sign-in that was restarted, cancelled or closed since are ignored.
 */
export function useEngineLogin({ api, base, reported = null, isEager = false, keepChrome = false, onConnected }) {
  const [login, setLogin] = useState(reported || (isEager ? { state: "starting" } : null));
  const [error, setError] = useState("");
  const [isStarting, setIsStarting] = useState(isEager);
  const attempt = useRef(0);
  // Sign-in abandoned: a list reloaded just before must not bring it back.
  const dismissed = useRef(0);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  useEffect(() => () => { attempt.current += 1; }, []);
  useEffect(() => { if (reported && (reported.startedAt ?? 0) > dismissed.current) setLogin(reported); }, [reported]);

  const settle = useCallback((next) => {
    if (next?.state === "connected") { setLogin(null); onConnectedRef.current?.(); } else setLogin(next);
  }, []);

  const start = useCallback(async () => {
    const current = ++attempt.current;
    const isStale = () => current !== attempt.current;
    setError("");
    setIsStarting(true);
    if (isEager) setLogin({ state: "starting" });
    try {
      const next = (await api(`${base}/login`, { method: "POST", ...(keepChrome ? { body: JSON.stringify({ keepChrome }) } : {}) })).login;
      if (!isStale()) settle(next);
    } catch (failure) {
      if (isStale()) return;
      if (isEager) setLogin(null);
      setError(failure.message);
    } finally { if (!isStale()) setIsStarting(false); }
  }, [api, base, isEager, keepChrome, settle]);

  const isActive = ACTIVE.has(login?.state);
  useEffect(() => {
    if (!isActive) return undefined;
    const timer = setInterval(async () => {
      const current = attempt.current;
      const next = await api(`${base}/login`).catch(() => null);
      if (current === attempt.current && next?.login) settle(next.login);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [isActive, api, base, settle]);

  async function input(payload) {
    const current = attempt.current;
    const next = (await api(`${base}/login/input`, { method: "POST", body: JSON.stringify(payload) })).login;
    if (current === attempt.current) settle(next);
  }

  const release = () => api(`${base}/login`, { method: "DELETE" }).catch(() => {});

  async function cancel() {
    attempt.current += 1;
    dismissed.current = Math.max(dismissed.current, login?.startedAt ?? 0);
    setLogin(null);
    setIsStarting(false);
    await release();
  }

  return { login, error, setError, isActive, isStarting, start, input, cancel, release };
}
