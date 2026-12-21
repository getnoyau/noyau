// Demo of the certified skills catalogue and the project starter packs (docs/skills-catalogue.md), without a server.
const KINDS = ["web-app", "website", "api", "mobile", "scripts", "non-code"];
const ENGINES = { claude: "full (.claude/skills)", codex: "full (.agents/skills)", antigravity: "full (.agents/skills)" };
const skill = (id, title, description, kinds, license, repo, scripts = []) => ({
  id, title, description, kinds, license,
  source: repo ? { repo, commit: "c82f95bc9d46711013adb11f692bcd915f559ce0", path: `skills/${id}`, url: `https://github.com/${repo}/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/${id}` } : { repo: "local", commit: "e43d89a4a1f2c3d4e5f60718293a4b5c6d7e8f90", path: `noyau/${id}`, url: "" },
  contentHash: `${id.length}f3a9c1e2b7d4`.padEnd(64, "0"), version: `${id.length}f3a9c1e2b7d4`.slice(0, 12),
  review: { verdict: "passed", scripts }, engines: ENGINES, fileCount: 2 + scripts.length, bytes: 9000,
});
const SKILLS = [
  skill("brief-writer", "Brief writer", "Write a clear task brief for another agent: goal, scope, limits and acceptance criteria anyone can check.", KINDS, "MIT"),
  skill("mission-progress", "Mission progress", "Keep a feature list with status and proof, so long tasks resume from facts after a pause.", KINDS, "MIT"),
  skill("verify", "Verify a change for real", "Run the app and try a change like a user would, with a screenshot or output as proof and one case that must fail.", ["web-app", "website", "api", "mobile", "scripts"], "MIT"),
  skill("review-rules", "Review rules", "Write a short REVIEW.md that tells an AI reviewer what matters in your repository. Comes with a template.", ["web-app", "website", "api", "mobile", "scripts"], "MIT"),
  skill("flaky-triage", "Flaky test triage", "Tell a flaky end-to-end test from a real bug, then fix it or quarantine it with an owner.", ["web-app", "website", "mobile"], "MIT"),
  skill("frontend-design", "Frontend design", "Build distinctive, production-grade interfaces instead of generic-looking ones.", ["web-app", "website", "mobile"], "Apache-2.0", "anthropics/skills"),
  skill("webapp-testing", "Web app testing", "Test a local web app with Playwright: start the server, click through, read console logs, take screenshots.", ["web-app", "website"], "Apache-2.0", "anthropics/skills", [{ path: "scripts/with_server.py", notes: ["runs-commands (line 17)"] }]),
  skill("skill-creator", "Skill creator", "Create and improve skills, and measure whether they trigger and help.", KINDS, "Apache-2.0", "anthropics/skills", [{ path: "scripts/run_eval.py", notes: ["runs-commands (line 12)"] }]),
];
const PACKS = {
  "web-app": { skills: ["brief-writer", "mission-progress", "verify", "review-rules", "flaky-triage", "frontend-design", "webapp-testing", "skill-creator"], preset: "auto", review: "main" },
  website: { skills: ["brief-writer", "mission-progress", "verify", "review-rules", "flaky-triage", "frontend-design", "webapp-testing", "skill-creator"], preset: "auto", review: "main" },
  api: { skills: ["brief-writer", "mission-progress", "verify", "review-rules", "skill-creator"], preset: "auto", review: "main" },
  mobile: { skills: ["brief-writer", "mission-progress", "verify", "review-rules", "flaky-triage", "frontend-design", "skill-creator"], preset: "auto", review: "main" },
  scripts: { skills: ["brief-writer", "mission-progress", "verify", "review-rules", "skill-creator"], preset: "auto", review: "main" },
  "non-code": { skills: ["brief-writer", "mission-progress", "skill-creator"], preset: "safe", review: "suggest" },
};

export function createCatalogueDemo({ project }) {
  // scope -> { id: { version, update } }; the demo marks one skill of the first project as out of date.
  const installed = {};
  const stateOf = (scope) => (installed[scope] ||= {});
  const passes = {};
  const route = function route(method, url, body = {}) {
    const { pathname } = new URL(url, "http://demo.local");
    const patterns = pathname.match(/^\/api\/projects\/([^/]+)\/bug-patterns(?:\/(run|schedule))?$/);
    if (patterns) {
      const id = decodeURIComponent(patterns[1]);
      const at = Date.parse("2026-12-18T09:30:00Z");
      if (patterns[2] === "run") passes[id] = { ...(passes[id] || { scheduled: false, nextRunAt: null }), lastRun: { at, status: "ok", thread: { id: "demo-bug-patterns", name: "Bug patterns" } } };
      if (patterns[2] === "schedule") passes[id] = { ...(passes[id] || { lastRun: null }), scheduled: body.on === true, nextRunAt: body.on === true ? at + 14 * 86_400_000 : null };
      return { pass: passes[id] || null, everyDays: 14, ...(patterns[2] === "run" ? { run: passes[id].lastRun } : {}) };
    }
    if (pathname === "/api/starter-packs" && method === "GET") {
      return { kinds: KINDS, packs: PACKS, skills: SKILLS.map(({ id, title, description }) => ({ id, title, description })) };
    }
    const pack = pathname.match(/^\/api\/projects\/([^/]+)\/starter-pack$/);
    if (pack) {
      const id = decodeURIComponent(pack[1]);
      const kind = KINDS.includes(new URL(url, "http://demo.local").searchParams.get("kind")) ? new URL(url, "http://demo.local").searchParams.get("kind") : "web-app";
      if (method === "GET") return { kinds: KINDS, suggested: "web-app", pack: { kind, ...PACKS[kind], stacks: ["node"], finishRules: { tests: true, build: true, version: false, commands: ["npm run lint"] } }, hasReviewRules: false, installed: stateOf(`project:${id}`) };
      const ids = Array.isArray(body.skills) ? body.skills : [];
      for (const skillId of ids) stateOf(`project:${id}`)[skillId] = { version: "demo", update: false, roots: [0, 1] };
      const applied = ["preset", "review", "rules", "reviewRules"].filter((key) => body[key] !== undefined).map((key) => ({ preset: "permissionPreset", review: "taskReview", rules: "finishRules", reviewRules: "reviewRules" })[key]);
      return { project: project(id), applied, results: [...ids, ...(body.reviewRules ? ["REVIEW.md"] : [])].map((item) => ({ id: item, ok: true })) };
    }
    if (!pathname.startsWith("/api/skills/certified")) return undefined;
    if (pathname === "/api/skills/certified" && method === "GET") return { generatedAt: "2026-12-18T00:00:00.000Z", origin: "bundled", kinds: KINDS, packs: PACKS, skills: SKILLS };
    const scoped = pathname.match(/^\/api\/skills\/certified\/([^/]+)(?:\/([^/]+))?$/);
    if (!scoped) return undefined;
    const scope = decodeURIComponent(scoped[1]);
    const state = stateOf(scope);
    if (method === "POST") {
      for (const id of Array.isArray(body.ids) ? body.ids : []) state[id] = { version: "demo", update: false, roots: [0] };
      return { results: (body.ids || []).map((id) => ({ id, ok: true })), installed: state };
    }
    if (method === "DELETE" && scoped[2]) { delete state[decodeURIComponent(scoped[2])]; return { installed: state }; }
    return { installed: state };
  };
  // Certified skills turned on in a scope, as skill rows: the skills list of the demo shows them.
  route.rowsIn = (scope, now) => Object.keys(installed[scope] || {}).map((id) => {
    const found = SKILLS.find((item) => item.id === id);
    return { name: id, root: 0, title: found?.title || id, description: found?.description || "", category: "Certified", modified: now, size: 1200, addedBy: "demo", addedByName: "Alex", addedAt: now, linked: null, readOnly: false };
  });
  return route;
}
