// SPDX-License-Identifier: AGPL-3.0-only
// Fake Git for demo mode and the e2e bench: a small "atelier" repository captured once (git-demo.json), made-up GitHub PRs.
import fixtures from "./git-demo-data.js";

const ISO = /"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))"/g;

// Captured dates are shifted so the last round dates from a few minutes ago.
function rebased(now) {
  const text = JSON.stringify(fixtures);
  const latest = Math.max(...[...text.matchAll(ISO)].map((match) => Date.parse(match[1])));
  const shift = now - 3 * 60_000 - latest;
  return JSON.parse(text.replace(ISO, (_, date) => JSON.stringify(new Date(Date.parse(date) + shift).toISOString())));
}

export function createGitDemo({ gh = "ok", now = Date.now(), branchFor = () => null } = {}) {
  const data = rebased(now);
  const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const checks = (items) => ({ total: items.length, passed: items.filter((item) => item.state === "passed").length, failed: items.filter((item) => item.state === "failed").length, pending: items.filter((item) => item.state === "pending").length, state: items.some((item) => item.state === "failed") ? "failed" : items.some((item) => item.state === "pending") ? "pending" : items.length ? "passed" : "none", items });
  const check = (name, state) => ({ name, workflow: "CI", state, conclusion: state === "failed" ? "FAILURE" : state === "passed" ? "SUCCESS" : null, url: "", runId: 1 });
  const pr = (number, extra) => ({ number, title: "", url: `https://github.com/demo/atelier/pull/${number}`, state: "OPEN", draft: false, author: "camille-demo", head: "feat/remises", base: "main", headOid: "abc123", updatedAt: ago(12), createdAt: ago(300), reviewDecision: "REVIEW_REQUIRED", mergeable: "MERGEABLE", additions: 31, deletions: 7, labels: [], checks: checks([check("test (node 22)", "failed"), check("lint", "passed"), check("build", "passed")]), ...extra });
  const prs = [
    pr(42, { title: "Codes promo au paiement" }),
    pr(41, { title: "Panier : fusion des lignes identiques", head: "fix/panier", reviewDecision: "APPROVED", checks: checks([check("test (node 22)", "passed"), check("lint", "passed")]) }),
    pr(39, { title: "Page produit plus rapide", head: "perf/produit", author: "sam-demo", draft: true, checks: checks([check("test (node 22)", "passed"), check("build", "pending")]) }),
    pr(35, { title: "Nouvelle grille de prix", state: "MERGED", head: "feat/prix", reviewDecision: "APPROVED", checks: checks([]) }),
  ];
  const detail = { ...prs[0], body: "Ajoute les codes BIENVENUE et FIDELE au panier, avec un champ au paiement.\n\n- remise arrondie au centime\n- tests unitaires", viewer: "camille-demo", mergeState: "BLOCKED", reviews: [], latestReviews: [{ author: "sam-demo", state: "CHANGES_REQUESTED", body: "Le code devrait ignorer les espaces autour.", submittedAt: ago(40) }], comments: [{ author: "sam-demo", body: "Pense à afficher la remise à part du total.", createdAt: ago(90), url: "" }], commits: [{ hash: "c1", short: "c1a2b3c", subject: "feat(remises): codes promo de base", date: ago(200), authors: ["camille-demo"] }, { hash: "c2", short: "d4e5f6a", subject: "feat(panier): total avec code promo", date: ago(30), authors: ["camille-demo"] }], files: data.diff.base.files.map((file) => ({ path: file.path, added: file.added, removed: file.removed, viewed: "UNVIEWED" })), reviewRequests: ["sam-demo"] };
  let links = [{ number: 42, state: "OPEN", watch: true, checkedAt: ago(1) }];
  let noyauReview = { running: false, review: null };
  const state = () => ({ ...data.state, remote: "git@github.com:demo/atelier.git", upstream: "origin/feat/remises", github: gh === "missing" ? { installed: false } : gh === "signed-out" ? { installed: true, authenticated: false } : { installed: true, authenticated: true, login: "camille-demo" }, branchPr: null, links: links.map((link) => { const item = prs.find((entry) => entry.number === link.number); return { ...link, title: item?.title, snapshot: { checks: item?.checks } }; }) });

  // Returns the simulated response, or undefined if the URL is not a Git route.
  // Same answers for every session; a session on a ticket gets its own branch name in them.
  return function route(method, url, body = {}) {
    const { pathname } = new URL(url, "http://demo.local");
    const branch = branchFor(decodeURIComponent(pathname.match(/^\/api\/sessions\/([^/]+)\//)?.[1] || ""));
    const result = answer(method, url, body);
    return branch && result && typeof result === "object" && result.branch === data.state.branch ? { ...result, branch, ...(result.upstream ? { upstream: `origin/${branch}` } : {}) } : result;
  };

  function answer(method, url, body) {
    const { pathname, searchParams: q } = new URL(url, "http://demo.local");
    if (/^\/api\/sessions\/[^/]+\/changes$/.test(pathname) && method === "GET") return q.get("summary") ? { repo: true, files: data.state.dirty, branch: data.state.branch, base: data.state.base } : { repo: true, files: data.diff.uncommitted.files, commits: data.commits.commits, undo: {}, onBranch: true, behind: 0 };
    if (/^\/api\/sessions\/[^/]+\/preview$/.test(pathname)) return { state: "idle", running: false, script: "dev" };
    const match = pathname.match(/^\/api\/sessions\/[^/]+\/git\/(.+)$/);
    if (!match) return undefined;
    const path = match[1];
    if (path === "state") return state();
    if (path === "diff") {
      const source = q.get("source"); const ref = q.get("ref");
      if (source === "turn") return ref === "all" ? data.diff.all : ref && ref === data.diff.turnFirst.ref ? data.diff.turnFirst : data.diff.turn;
      if (source === "commit") return data.commitDiffs[ref] || data.commitDiffs[data.commits.commits[0].hash];
      return data.diff[source] || data.diff.uncommitted;
    }
    if (path === "turns") return { turns: data.diff.turn.turns };
    if (path === "commits") return data.commits;
    if (path === "files") return data.files;
    if (path === "file") return method === "PUT" ? { path: body.path, version: "v2", size: String(body.content || "").length } : data.file[q.get("path")] || { path: q.get("path"), content: "// Fichier de démonstration\n", version: "v1", language: "javascript", readOnly: false };
    if (path === "draft") return { commit: { subject: "feat(remises): code promo au paiement et tests", body: "Le total accepte un code promo ; le paiement affiche le champ.\nAjoute les tests des remises.", files: data.state.dirty, source: "ai", convention: { conventional: true }, branch: data.state.branch, base: data.state.base, onBase: false }, pr: { title: "Code promo au paiement", body: "## Résumé\n- code promo au total\n- champ au paiement\n- tests" } };
    if (path === "ship") return { commit: { commit: "9f8e7d6", subject: body.subject }, push: body.push ? { pushed: true, branch: data.state.branch } : null, pr: body.pr ? { url: "https://github.com/demo/atelier/pull/43", number: 43, created: true, title: body.pr.title } : null };
    if (path === "github") return state().github;
    if (path === "prs") { const wanted = q.get("state") || "open"; const needle = (q.get("q") || "").toLowerCase(); return { repo: "demo/atelier", prs: prs.filter((item) => (wanted === "all" || item.state.toLowerCase() === wanted) && (!needle || `${item.number} ${item.title} ${item.author}`.toLowerCase().includes(needle))) }; }
    if (path === "prs/42") return detail;
    if (/^prs\/\d+$/.test(path)) return { ...detail, ...prs.find((item) => `prs/${item.number}` === path), latestReviews: [], comments: [] };
    if (/^prs\/\d+\/diff$/.test(path)) return { files: data.diff.base.files };
    if (/^prs\/\d+\/merge$/.test(path)) return { merged: !body.auto, auto: Boolean(body.auto) };
    // "Review this PR": running on the first answer, posted on the next poll.
    if (/^prs\/\d+\/noyau-review$/.test(path)) {
      if (method === "POST") noyauReview = { running: true, review: null };
      else if (noyauReview.running) noyauReview = { running: false, review: { state: "posted", number: 42, head: detail.headOid, engine: "codex", verdict: "changes", url: "https://github.com/demo/atelier/pull/42#pullrequestreview-1", at: ago(0) } };
      return noyauReview;
    }
    if (/^prs\/\d+\//.test(path)) return { ok: true };
    if (path === "links" && method === "POST") { links = [...links.filter((link) => link.number !== body.number), { number: body.number, state: "OPEN", watch: false }]; return { ok: true }; }
    if (path === "links") return { links: state().links };
    const link = path.match(/^links\/(\d+)(\/watch)?$/);
    if (link) { const number = Number(link[1]); links = link[2] ? links.map((item) => item.number === number ? { ...item, watch: Boolean(body.watch) } : item) : links.filter((item) => item.number !== number); return { ok: true }; }
    return undefined;
  }
}
