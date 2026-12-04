// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { profileCacheKey } from "../profile.js";

const SORT_MODES = ["recent", "alpha", "project"];
const INTERACTION_THROTTLE_MS = 3000;
const MAX_REMEMBERED_AGENTS = 200;

function readSortMode() {
  try { return localStorage.getItem(profileCacheKey("agents-sort-mode")) || "recent"; } catch { return "recent"; }
}

function saveSortMode(mode) {
  try { localStorage.setItem(profileCacheKey("agents-sort-mode"), mode); } catch {}
}

function readLastInteracted() {
  try {
    return JSON.parse(localStorage.getItem(profileCacheKey("agents-last-interacted")))
      || JSON.parse(localStorage.getItem(profileCacheKey("agents-last-opened")))
      || {};
  } catch {
    return {};
  }
}

// Sort order of the agent list, and the last real activity per agent that « Récents » sorts by.
export function useAgentSort() {
  const [agentSortMode, setAgentSortMode] = useState(readSortMode);
  const [lastInteractedMap, setLastInteractedMap] = useState(readLastInteracted);

  // « Récents » follows real activity (typing, sending, files, new agents), never a mere open.
  const registerAgentInteraction = useCallback((id) => {
    if (!id) return;
    const now = Date.now();
    setLastInteractedMap((prev) => {
      if (now - (prev[id] || 0) < INTERACTION_THROTTLE_MS) return prev;
      // Bounded: deleted agents would otherwise stay in this map forever.
      const next = Object.fromEntries(Object.entries({ ...prev, [id]: now }).sort((a, b) => b[1] - a[1]).slice(0, MAX_REMEMBERED_AGENTS));
      try { localStorage.setItem(profileCacheKey("agents-last-interacted"), JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const handler = (event) => {
      if (event.detail?.id) registerAgentInteraction(event.detail.id);
    };
    window.addEventListener("noyau:agent-interact", handler);
    return () => window.removeEventListener("noyau:agent-interact", handler);
  }, [registerAgentInteraction]);

  const changeAgentSortMode = useCallback((next) => {
    setAgentSortMode(next);
    saveSortMode(next);
  }, []);

  const cycleAgentSort = useCallback(() => {
    setAgentSortMode((current) => {
      const next = SORT_MODES[(SORT_MODES.indexOf(current) + 1) % SORT_MODES.length];
      saveSortMode(next);
      return next;
    });
  }, []);

  return { agentSortMode, lastInteractedMap, registerAgentInteraction, changeAgentSortMode, cycleAgentSort };
}
