// SPDX-License-Identifier: AGPL-3.0-only
import { antigravitySignInKeys, claudeSignInKeys, engineSetupPending } from "../engine-setup.js";
import { answerKeys, parsePanePrompt } from "../pane-prompt.js";
import { isSamePermission, withAsked } from "../permission-subject.js";
import { noteWait } from "../permission-waits.js";
import { validSessionId } from "../tmux.js";
import { createRouter } from "./router.js";

// Lines of scrollback read to find the question the agent asks.
const PROMPT_CAPTURE_LINES = 200;
const NOT_FOUND = "Agent not found.";
const READ_ONLY = "This agent is shared with you as read-only.";

// Choice labels compared without case, spaces or punctuation: a re-wrapped question keeps the same choices.
const promptChoiceKey = (label) => String(label || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function sameChoices(candidate, labels) {
  if (!Array.isArray(labels) || candidate.options.length !== labels.length) return false;
  return candidate.options.every((option, index) => promptChoiceKey(option.label) === promptChoiceKey(labels[index]));
}

// Answers typed into an agent's terminal from the interface: menu choices, Claude sign-in, dismissing a wait.
// toolCalls(id): the calls of the agent's transcript, to show the exact command of a permission.
export function sessionPromptRoutes({ promptWatcher, relaunchClaude = null, sessionOwned, sessionVisible, sessionWritable, store, switchExpiredClaude = null, permissionWaits = null, tmux, toolCalls = async () => [] }) {
  const router = createRouter();
  // Refuses unless the caller may drive the agent; returns true when the response was sent.
  const refuseUnlessWritable = (request, response) => {
    const id = request.params.id;
    if (validSessionId(id) && sessionWritable(request.profile.id, id)) return false;
    const seen = validSessionId(id) && sessionVisible(request.profile.id, id);
    response.status(seen ? 403 : 404).json({ error: seen ? READ_ONLY : NOT_FOUND });
    return true;
  };

  // The open question alone, without the conversation: lets a toast answer a permission request in place.
  router.get("/api/sessions/:id/prompt", async (request, response, next) => {
    try {
      if (refuseUnlessWritable(request, response)) return;
      const id = request.params.id;
      const prompt = parsePanePrompt(await tmux.capture(id, PROMPT_CAPTURE_LINES)) || parsePanePrompt(await tmux.captureVisible(id));
      if (prompt) permissionWaits?.follow(id);
      response.set("Cache-Control", "no-store").json({ prompt: withAsked(prompt, prompt ? await toolCalls(id) : []) });
    } catch (error) {
      next(error);
    }
  });

  // The screen is read again here: if the question changed since it was shown, nothing is sent.
  router.post("/api/sessions/:id/prompt-answer", async (request, response, next) => {
    try {
      if (refuseUnlessWritable(request, response)) return;
      const id = request.params.id;
      // A fresh capture (no cache), the visible screen as fallback: a resize or a late read must not miss the answer.
      tmux.invalidateReads(["capture-pane", "-t", id]);
      const prompt = parsePanePrompt(await tmux.capture(id, PROMPT_CAPTURE_LINES)) || parsePanePrompt(await tmux.captureVisible(id));
      if (!prompt) return response.status(409).json({ error: "There is no open question in the terminal. The agent may have already continued." });
      const { fingerprint, asked: askedKey, labels } = request.body || {};
      const calls = await toolCalls(id);
      const isSame = isSamePermission(prompt, calls, { fingerprint, askedKey }) ?? (prompt.fingerprint === fingerprint || sameChoices(prompt, labels));
      if (!isSame) {
        return response.status(409).json({ error: "The question changed in the terminal. Check it, then answer again." });
      }
      const keys = answerKeys(prompt, Number(request.body?.option), request.body?.text);
      if (!keys) return response.status(400).json({ error: "Invalid answer." });
      await tmux.sendKeys(id, keys);
      noteWait(prompt, calls);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // Menu open over the composer (Codex command center, resume list…): closes it without typing anything.
  router.post("/api/sessions/:id/composer", async (request, response, next) => {
    try {
      if (refuseUnlessWritable(request, response)) return;
      const { ok, kind } = await tmux.returnToComposer(request.params.id);
      if (!ok) return response.status(409).json({ error: kind === "question" ? "The agent is waiting for an answer. Reply to its question first." : "The menu is still open. Close it in the terminal." });
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // Claude sign-in from the thread: only the agent's owner types there, never someone it is shared with.
  router.post("/api/sessions/:id/claude-sign-in", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionOwned(request.profile.id, id)) return response.status(404).json({ error: NOT_FOUND });
      tmux.invalidateReads(["capture-pane", "-t", id]);
      const setup = engineSetupPending(await tmux.captureVisible(id), store.get(id)?.assistant);
      if (setup?.engine === "claude" && setup.step === "expired" && request.body?.action === "switch" && typeof switchExpiredClaude === "function") {
        const result = await switchExpiredClaude(id);
        if (!result?.switched) return response.status(409).json({ error: "No other active Claude account is available. Relaunch or sign in again." });
        return response.json({ ok: true, ...result });
      }
      if (setup?.engine === "claude" && setup.refused && request.body?.action === "relaunch" && typeof relaunchClaude === "function") {
        await relaunchClaude(id);
        return response.json({ ok: true, relaunched: true });
      }
      const keys = claudeSignInKeys(setup, request.body?.action, request.body?.code) || antigravitySignInKeys(setup, request.body?.action, request.body?.action === "accept" ? request.body?.share === true : request.body?.code);
      if (!keys && setup?.engine === "antigravity") {
        const badCode = setup.step === "code" && request.body?.action === "code";
        return response.status(409).json({ error: badCode
          ? "Invalid sign-in code. Paste the code Google shows, or the full address of the page you land on."
          : "The Antigravity sign-in step changed in the terminal. Check it and try again." });
      }
      if (!keys) {
        const badCode = setup?.engine === "claude" && request.body?.action === "code";
        const error = badCode
          ? "Invalid sign-in code. Paste the code Claude displays after you sign in."
          : "The Claude sign-in step changed in the terminal. Check it and try again.";
        return response.status(409).json({ error });
      }
      await tmux.sendKeys(id, keys);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/sessions/:id/dismiss-waiting", async (request, response, next) => {
    try {
      if (refuseUnlessWritable(request, response)) return;
      const id = request.params.id;
      const current = store.get(id);
      if (!current) return response.status(404).json({ error: NOT_FOUND });
      promptWatcher.dismiss(id);
      if (current.agentState === "waiting") await store.set(id, { ...current, agentState: "available", agentStateUpdatedAt: new Date().toISOString() });
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
