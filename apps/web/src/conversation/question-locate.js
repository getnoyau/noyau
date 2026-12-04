// SPDX-License-Identifier: AGPL-3.0-only
// Finds where a detected question sits in the rendered reply, to scroll to it and highlight it.
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th";

export function normalizeForMatch(text) {
  return String(text || "")
    .replace(/[*_`#>~]/g, "")
    .replace(/[’‘]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Deepest block of `root` whose text holds the question, else null. */
export function findQuestionBlock(root, question) {
  if (!root) return null;
  const full = normalizeForMatch(question);
  if (!full) return null;
  // Long questions may be split across inline markup; the opening or closing words are enough to place them.
  const needles = [full, full.slice(0, 40), full.slice(-30)].filter((needle) => needle.length >= 4);
  const blocks = [...root.querySelectorAll(BLOCKS)];
  for (const needle of needles) {
    const hits = blocks.filter((block) => normalizeForMatch(block.textContent).includes(needle));
    const deepest = hits.find((block) => !hits.some((other) => other !== block && block.contains(other)));
    if (deepest) return deepest;
  }
  return null;
}

export function revealQuestion(root, question, { duration = 2400 } = {}) {
  const target = findQuestionBlock(root, question) || root;
  if (!target) return null;
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  target.classList.remove("agent-chat-question-target");
  void target.offsetWidth; // restarts the highlight when clicked again
  target.classList.add("agent-chat-question-target");
  setTimeout(() => target.classList.remove("agent-chat-question-target"), duration);
  return target;
}
