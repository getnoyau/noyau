// SPDX-License-Identifier: AGPL-3.0-only
// PR Review Guides & GitHub PR Stack detection (inspired by T3 Code source-control.md, MIT).

const HIGH_RISK_PATH = /(auth|security|sandbox|vault|crypto|permission|route|middleware|migration|schema|payment|billing|token|secret|index\.js|server\.js)/i;
const MECHANICAL_PATH = /(\.(test|spec)\.|__tests__|locales\/|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|\.css$|\.svg$|\.md$)/i;

export function buildPrReviewGuide({ pr = {}, files = [] } = {}) {
  const lookClosely = [];
  const core = [];
  const mechanical = [];
  let totalAdded = 0;
  let totalRemoved = 0;

  for (const file of files) {
    const filePath = String(file.path || file.filename || "");
    const added = Number(file.additions ?? file.added ?? 0);
    const removed = Number(file.deletions ?? file.removed ?? 0);
    totalAdded += added;
    totalRemoved += removed;
    const patch = String(file.patch || "");
    const signals = [];
    if (HIGH_RISK_PATH.test(filePath)) signals.push("Sensitive path (auth/security/routing/state)");
    if (/\beval\(|dangerouslySetInnerHTML|execSync|child_process|password|token|secret/i.test(patch)) signals.push("Touches sensitive API or credentials");
    if (added + removed >= 180) signals.push(`Large change (+${added}/-${removed})`);
    const entry = { path: filePath, added, removed, signals };
    if (MECHANICAL_PATH.test(filePath) && !signals.length) mechanical.push(entry);
    else if (signals.length) lookClosely.push(entry);
    else core.push(entry);
  }

  return {
    prNumber: pr.number || null,
    title: pr.title || "",
    generatedAt: new Date().toISOString(),
    summary: `${files.length} file${files.length === 1 ? "" : "s"} (+${totalAdded} / -${totalRemoved}): ${lookClosely.length} to look closely at, ${core.length} core, ${mechanical.length} mechanical/tests.`,
    sections: [
      ...(lookClosely.length ? [{ id: "look-closely", title: "Look closely", tone: "warn", items: lookClosely }] : []),
      ...(core.length ? [{ id: "core", title: "Core changes", tone: "default", items: core }] : []),
      ...(mechanical.length ? [{ id: "mechanical", title: "Tests, styles & mechanical", tone: "muted", items: mechanical }] : []),
    ],
  };
}

// Walks baseRefName -> headRefName among open PRs to build a bottom-up merge stack for `targetNumber`.
export function detectPrStack(openPrs = [], targetNumber) {
  const byNumber = new Map(openPrs.map((pr) => [Number(pr.number), pr]));
  const byHead = new Map(openPrs.filter((pr) => pr.headRefName).map((pr) => [pr.headRefName, pr]));
  const target = byNumber.get(Number(targetNumber));
  if (!target) return [];
  const chain = [target];
  const seen = new Set([Number(target.number)]);
  let cursor = target;
  while (cursor?.baseRefName && byHead.has(cursor.baseRefName)) {
    const parent = byHead.get(cursor.baseRefName);
    if (!parent || seen.has(Number(parent.number))) break;
    seen.add(Number(parent.number));
    chain.unshift(parent);
    cursor = parent;
  }
  return chain.map((pr) => ({ number: Number(pr.number), title: pr.title, headRefName: pr.headRefName, baseRefName: pr.baseRefName }));
}
