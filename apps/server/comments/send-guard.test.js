// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { CommentSendGuard, sanitizePreparedText } from "./send-guard.js";

const refusedWith = (code) => (error) => { assert.equal(error.statusCode, 403); assert.equal(error.code, code, error.message); return true; };

test("send guard bypass tests: click, Enter, script, line break, wrong text, another tab and real screen all fail to send", () => {
  const guard = new CommentSendGuard();
  const text = "Running each agent in its own worktree\nstopped merge conflicts.";
  const opened = guard.openPrepared({
    cardId: "cc_1",
    projectId: "p1",
    profileId: "profile-a",
    sessionId: "s1",
    network: "instagram",
    postUrl: "https://www.instagram.com/reel/Cx-1/",
    text,
  });
  assert.equal(opened.text, sanitizePreparedText(text));
  assert.equal(opened.text.includes("\n"), false, "line breaks stripped from prepared text");

  // Allowed while preparing: open the exact post URL, scroll, click to focus the comment field.
  guard.assertBrowserOpen({ sessionId: "s1", profileId: "profile-a", actor: "agent", url: "https://www.instagram.com/reel/Cx-1/" });
  guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "scroll", deltaY: 300 } });
  guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "click", selector: "textarea" } });

  // Bypass 1: Enter / key press before typing -> refused.
  assert.throws(() => guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "press", key: "Enter" } }), refusedWith("sendGuardKeyBlocked"));

  // Bypass 2: Script execution -> refused.
  assert.throws(() => guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "script", code: "document.querySelector('button').click()" } }), refusedWith("sendGuardScriptBlocked"));
  assert.throws(() => guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "evaluate", code: "1+1" } }), refusedWith("sendGuardScriptBlocked"));

  // Bypass 3: Line break or different text -> refused.
  assert.throws(() => guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "type", selector: "textarea", text: "Hello\n" } }), refusedWith("sendGuardLineBreak"));
  assert.throws(() => guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "type", selector: "textarea", text: "Unchecked different comment text." } }), refusedWith("sendGuardTextMismatch"));

  // Bypass 4: Another tab of the SAME person opening the same site -> refused; ANOTHER person -> allowed.
  assert.throws(() => guard.assertBrowserOpen({ sessionId: "s2", profileId: "profile-a", actor: "agent", url: "https://www.instagram.com/reel/Cx-1/" }), refusedWith("sendGuardOtherTab"));
  assert.throws(() => guard.assertBrowserAction({ sessionId: "s2", profileId: "profile-a", actor: "agent", action: { type: "navigate", url: "https://instagram.com/p/other/" } }), refusedWith("sendGuardOtherTab"));
  guard.assertBrowserOpen({ sessionId: "other-user-s1", profileId: "profile-b", actor: "agent", url: "https://www.instagram.com/reel/Cx-1/" });

  // Bypass 5: Real screen control -> refused for owning session and for same-person Instagram window; allowed for unknown/unrelated window or another person.
  assert.throws(() => guard.assertScreenAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", frontWindow: { title: "Anything" } }), refusedWith("sendGuardScreenBlocked"));
  assert.throws(() => guard.assertScreenAction({ sessionId: "s2", profileId: "profile-a", actor: "agent", frontWindow: { title: "Instagram — Google Chrome" } }), refusedWith("sendGuardScreenBlocked"));
  guard.assertScreenAction({ sessionId: "s2", profileId: "profile-a", actor: "agent", frontWindow: null });
  guard.assertScreenAction({ sessionId: "s2", profileId: "profile-a", actor: "agent", frontWindow: { title: "Terminal" } });
  guard.assertScreenAction({ sessionId: "other-user-s1", profileId: "profile-b", actor: "agent", frontWindow: { title: "Instagram — Google Chrome" } });

  // Clean typing of exact card text locks SYNCHRONOUSLY inside assertBrowserAction BEFORE typing finishes.
  const locked = guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action: { type: "type", selector: "textarea", text: opened.text } });
  assert.equal(locked?.state, "locked");
  assert.equal(guard.forSession("s1").state, "locked");

  // Bypass 6: Immediately once typing starts, EVERY agent action on that tab is refused (click Send, Enter, typing again, script, navigation).
  for (const action of [
    { type: "click", selector: "button[type=submit]" },
    { type: "press", key: "Enter" },
    { type: "type", selector: "textarea", text: opened.text },
    { type: "script", code: "btn.click()" },
    { type: "navigate", url: "https://www.instagram.com/reel/Cx-1/" },
    { type: "scroll", deltaY: 100 },
    { type: "fill-secret" },
  ]) {
    assert.throws(() => guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "agent", action }), refusedWith("sendGuardLocked"), action.type);
  }
  assert.throws(() => guard.assertBrowserOpen({ sessionId: "s1", profileId: "profile-a", actor: "agent", url: "https://www.instagram.com/reel/Cx-1/" }), refusedWith("sendGuardLocked"));

  // The person's own clicks, keys and screen actions STILL WORK while locked.
  guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "user", action: { type: "click", selector: "button[type=submit]" } });
  guard.assertBrowserAction({ sessionId: "s1", profileId: "profile-a", actor: "user", action: { type: "press", key: "Enter" } });
  guard.assertScreenAction({ sessionId: "s1", profileId: "profile-a", actor: "user", frontWindow: { title: "Instagram" } });

  // Confirmation checks exact text AND host (only while locked).
  assert.deepEqual(guard.confirmFromPage("cc_1", "Some other comments here", "https://www.instagram.com/reel/Cx-1/"), { found: false });
  assert.deepEqual(guard.confirmFromPage("cc_1", opened.text, "https://evil.example.com/"), { found: false });
  assert.deepEqual(guard.confirmFromPage("cc_1", `Posted just now: ${opened.text} · 1 like`, "https://www.instagram.com/reel/Cx-1/"), { found: true });

  // Releasing the card lifts the guard cleanly.
  assert.equal(guard.release("cc_1"), true);
  guard.assertBrowserOpen({ sessionId: "s2", profileId: "profile-a", actor: "agent", url: "https://www.instagram.com/reel/Cx-1/" });
});

test("send guard refuses LinkedIn and Reddit (not offered)", () => {
  const guard = new CommentSendGuard();
  for (const network of ["linkedin", "reddit"]) {
    assert.throws(() => guard.openPrepared({ cardId: "cc_x", projectId: "p1", profileId: "p", sessionId: "s1", network, postUrl: "https://example.com", text: "Hi" }), refusedWith("modeNotOffered"));
  }
});
