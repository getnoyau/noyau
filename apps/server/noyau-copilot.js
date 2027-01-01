// SPDX-License-Identifier: AGPL-3.0-only
// Natural-language action planner to drive Noyau (Ctrl+K / dictation).
import { workedTime } from "../../packages/shared/thread-lanes.js";

const ENGINES = [
  ["codex", /\bcodex\b/i],
  ["claude", /\bclaude\b/i],
  ["antigravity", /\bantigravity\b/i],
  ["gemini", /\bgemini\b/i],
  ["opencode", /\bopencode\b/i],
  ["cursor", /\bcursor\b/i],
];

const NAV_TARGETS = [
  { re: /\b(workflows?|automations?)\b/i, type: "event", event: "noyau:open-workflows", label: "Ouvrir les workflows durables" },
  { re: /\b(navigateur|browser|aper[çc]u)\b/i, type: "event", event: "noyau:open-browser", label: "Open the built-in browser" },
  { re: /\b(accueil|dashboard|home)\b/i, type: "view", view: "dashboard", label: "Go to Home" },
  { re: /\b(projets?|projects?)\b/i, type: "view", view: "projects", label: "Aller aux Projets" },
  { re: /\b(t[aâ]ches?|todos?)\b/i, type: "view", view: "todos", label: "Go to Tasks" },
  { re: /\b(notes?|carnets?)\b/i, type: "view", view: "notes", label: "Aller aux Notes" },
  { re: /\b(calendrier|calendar|agenda)\b/i, type: "view", view: "calendar", label: "Aller au Calendrier" },
  { re: /\b(r[eé]glages?|param[eè]tres?|settings?)\b/i, type: "view", view: "settings", label: "Go to Settings" },
];

function findMentionedSession(text, sessions, activeSessionId) {
  const lower = text.toLocaleLowerCase("fr");
  const sorted = [...(sessions || [])].sort((a, b) => (b.name?.length || 0) - (a.name?.length || 0));
  for (const s of sorted) {
    if (s.name && lower.includes(s.name.toLocaleLowerCase("fr"))) return s;
  }
  return activeSessionId ? (sessions || []).find((s) => s.id === activeSessionId) || null : null;
}

export function deterministicCopilotPlan({ prompt, sessions = [], activeSessionId = null, now = Date.now() }) {
  const text = String(prompt || "").trim();
  if (!text) return null;

  // 1. Provider / model switch: "switch l'agent en codex", "passe X sur claude"
  if (/\b(switch|passe[rz]?|bascule[rz]?|change[rz]?|met[sz]?)\b/i.test(text)) {
    const engine = ENGINES.find(([, re]) => re.test(text))?.[0];
    if (engine) {
      const target = findMentionedSession(text, sessions, activeSessionId);
      if (target) {
        return {
          summary: `Basculer « ${target.name} » vers ${engine}`,
          requiresConfirm: true,
          actions: [{ type: "switch_engine", label: `Basculer « ${target.name} » vers ${engine}`, sessionId: target.id, sessionName: target.name, target: engine }],
        };
      }
    }
  }

  // 2. Close / archive agents idle for N minutes
  const idleMatch = text.match(/\b(?:ferme[rz]?|archive[rz]?|stop(?:pe[rz]?)?|close)\b.*?\b(\d+)\s*(min(?:utes?)?|m|h(?:eures?)?)\b/i)
    || (/\b(inactifs?|idle|dormants?)\b/i.test(text) && /\b(ferme|archive|stop|close)\b/i.test(text) ? [null, "20", "m"] : null);
  if (idleMatch) {
    const rawNum = Number(idleMatch[1] || 20);
    const isHours = /^h/i.test(idleMatch[2] || "");
    const minutes = Math.max(1, isHours ? rawNum * 60 : rawNum);
    const cutoff = now - minutes * 60_000;
    const candidates = (sessions || []).filter((s) => {
      if (s.canEdit === false || s.favorite) return false;
      if (["working", "limited"].includes(s.agentStatus?.state)) return false;
      const ts = workedTime(s) || Date.parse(s.createdAt || "") || 0;
      return ts > 0 && ts <= cutoff;
    });
    return {
      summary: candidates.length
        ? `Archiver ${candidates.length} agent(s) inactif(s) depuis > ${minutes} min`
        : `No agent idle for more than ${minutes} min`,
      requiresConfirm: candidates.length > 0,
      actions: candidates.length
        ? [{ type: "archive_idle", label: `Archiver ${candidates.map((c) => c.name).join(", ")}`, minutes, sessionIds: candidates.map((c) => c.id), names: candidates.map((c) => c.name) }]
        : [],
    };
  }

  // 3. Relay a request to an agent: "demande à Atlas de ...", "dis à Lumen : ..."
  const relayMatch = text.match(/^(?:demande[rz]?\s+[àa]|dis\s+[àa]|envoie[rz]?\s+[àa]|ask)\s+([^:,\n]+?)(?:\s+(?:de|d'|to)\s+|:\s*)(.+)$/i);
  if (relayMatch) {
    const targetQuery = relayMatch[1].trim();
    const message = relayMatch[2].trim();
    const target = findMentionedSession(targetQuery, sessions, null);
    if (target && message) {
      return {
        summary: `Send to "${target.name}": "${message.slice(0, 80)}"`,
        requiresConfirm: false,
        actions: [{ type: "send_agent", label: `Relay to ${target.name}`, targetId: target.id, targetName: target.name, message }],
      };
    }
  }

  // 4. Restart / stop an agent
  if (/\b(red[eé]marre[rz]?|restart|relance[rz]?)\b/i.test(text)) {
    const target = findMentionedSession(text, sessions, activeSessionId);
    if (target) {
      return {
        summary: `Restart "${target.name}"`,
        requiresConfirm: true,
        actions: [{ type: "restart_agent", label: `Restart "${target.name}"`, sessionId: target.id, sessionName: target.name }],
      };
    }
  }

  // 5. Navigation directe
  if (/\b(ouvre[rz]?|open|va\s+(?:sur|dans)|affiche[rz]?|montre[rz]?|show|go)\b/i.test(text)) {
    const nav = NAV_TARGETS.find((item) => item.re.test(text));
    if (nav) {
      return {
        summary: nav.label,
        requiresConfirm: false,
        actions: [nav.type === "event"
          ? { type: "emit_event", label: nav.label, event: nav.event }
          : { type: "navigate", label: nav.label, view: nav.view }],
      };
    }
  }

  return null;
}

export async function planCopilotActions({ prompt, sessions = [], activeSessionId = null, localLlm = null }) {
  const deterministic = deterministicCopilotPlan({ prompt, sessions, activeSessionId });
  if (deterministic) return { ...deterministic, source: "rules" };

  if (localLlm && typeof localLlm.complete === "function") {
    try {
      const agentList = sessions.slice(0, 20).map((s) => `${s.name} (${s.id}, ${s.assistant}, ${s.agentStatus?.state || "available"})`).join("; ");
      const raw = await localLlm.complete({
        system: "You are the Noyau copilot. Reply ONLY with valid JSON: {\"summary\":\"...\",\"requiresConfirm\":true|false,\"actions\":[...]}. Write the summary in the user's language. Allowed types: switch_engine(sessionId,target), send_agent(targetId,targetName,message), navigate(view), emit_event(event).",
        prompt: `Agents: ${agentList}\nActif: ${activeSessionId || "aucun"}\nDemande: ${prompt}`,
      });
      const parsed = JSON.parse(String(raw || "").replace(/^```json\s*|```$/g, "").trim());
      if (parsed && Array.isArray(parsed.actions)) {
        return { ...parsed, source: "llm" };
      }
    } catch {
      // Clean fallback if the local LLM is unavailable or returns non-JSON text.
    }
  }

  return {
    summary: "No automatic action recognized for this request.",
    requiresConfirm: false,
    actions: [],
    source: "none",
  };
}
