// SPDX-License-Identifier: AGPL-3.0-only
// Demo playbooks: the shipped catalog and in-memory runs, shaped by the same pure plan as the server.
import { COMMENT_NETWORKS, MOST_BY_SPACING, READY_COMMENT_MODES, adviceDailyMax, defaultDailyMax } from "../../../../packages/shared/comment-networks.js";
import { catalogCard, catalogOrder, defaultSettings, plan, runView } from "../../../../packages/shared/playbook-plan.js";
import { accountPlan, handleCandidates, prefillAccount, validateAccountForm, vaultName } from "../../../../packages/shared/social-account.js";
import { composeAvatar, composeBanner, taglineFrom } from "../../../../packages/shared/social-banner.js";

// Vite rewrites the glob call at build time (import.meta.glob is not a runtime function); under node it throws and tests pass their own books.
const SHIPPED = (() => { try { return Object.values(import.meta.glob("../../../../playbooks/*.json", { eager: true, import: "default" })); } catch { return []; } })();
// The demo project already has its code and legal pages; the paid store accounts are still to confirm.
const DEMO_MET = new Set(["app", "legal-pages"]);
const COVER = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1f2a44"/><stop offset="1" stop-color="#6d5dfc"/></linearGradient></defs><rect width="1080" height="1350" fill="url(#g)"/><text x="90" y="1120" fill="#fff" font-family="Inter, Arial, sans-serif" font-size="92" font-weight="700">3 tâches que Noyau</text><text x="90" y="1230" fill="#fff" font-family="Inter, Arial, sans-serif" font-size="92" font-weight="700">fait pendant ton café</text></svg>')}`;

// What a demo agent hands the visitor for their moments.
const DEMO_VALUES = {
  username: ["Atlas", "Atlas_App"], displayName: ["Atlas"], description: ["The official account of Atlas."], link: ["https://example.com"],
  community: ["SideProject"], title: ["We made Atlas and want your opinion"], text: ["Hello, I speak for Atlas.\n\nWhat would make you try it?"],
};

// Seeded "À valider" queue of a demo project: a post with feedback, a newsletter, and one already approved.
function seedReviews(projectId, at) {
  const by = { agentId: "demo-content", name: "Atlas · Contenu" };
  return [
    { id: "rv-demo-post", projectId, runId: null, stepId: null, kind: "image", title: "Post Instagram : la routine du matin", text: "Pendant que tu prends ton café, Noyau trie tes fichiers, prépare ta newsletter et relance les agents bloqués.", caption: "Ton équipe d'agents commence avant toi. #productivité #ia", media: { url: COVER }, scheduledAt: at + 2 * 86_400_000, status: "pending",
      comments: [{ id: "c-demo-1", at: at - 3_600_000, author: { kind: "founder", name: "" }, text: "Plus court sur la deuxième phrase.", appliedAt: at - 1_800_000 }], revisions: [{ at: at - 1_800_000, text: "Pendant que tu prends ton café, Noyau trie tes fichiers, rédige le brouillon de ta newsletter de la semaine et relance chacun des agents restés bloqués.", caption: "", by: "Atlas · Contenu" }], createdBy: by, createdAt: at - 7_200_000, updatedAt: at - 1_800_000, decidedAt: null },
    { id: "rv-demo-news", projectId, runId: null, stepId: null, kind: "text", title: "Newsletter de décembre", text: "Bonjour,\n\nCe mois-ci : les playbooks arrivent dans Noyau. Un objectif complet, appliqué à ton projet, avec les accès, les étapes et tes validations au même endroit.\n\nÀ très vite,\nL'équipe", caption: "", media: {}, scheduledAt: null, status: "pending", comments: [], revisions: [], createdBy: by, createdAt: at - 600_000, updatedAt: at - 600_000, decidedAt: null },
    { id: "rv-demo-old", projectId, runId: null, stepId: null, kind: "text", title: "Annonce de la bêta", text: "La bêta de Noyau est ouverte.", caption: "", media: {}, scheduledAt: null, status: "approved", comments: [], revisions: [], createdBy: by, createdAt: at - 5 * 86_400_000, updatedAt: at - 4 * 86_400_000, decidedAt: at - 4 * 86_400_000 },
  ];
}

// Avatar sources of a demo project: its own logo, Noyau's, a second mark, and what was uploaded during the visit.
const NOYAU_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><circle cx="256" cy="256" r="64" fill="#b8ff5e"/><g fill="none" stroke="#b8ff5e" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1 -128 -222"/></g></svg>';
const MONO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="22" fill="none" stroke="#f4f7f2" stroke-width="5"/><circle cx="32" cy="32" r="8" fill="#f4f7f2"/></svg>';
const DEMO_LOGO = "public/logo.svg";
// The logo detected for a demo project, kept aside once the founder picks another one.
const autoLogo = (item) => item?.autoLogoUrl || item?.logoUrl;
const svgOf = (dataUrl) => (typeof dataUrl === "string" && dataUrl.startsWith("data:image/svg+xml;utf8,") ? decodeURIComponent(dataUrl.slice("data:image/svg+xml;utf8,".length)) : null);

export function createPlaybooksDemo({ books = SHIPPED, now = () => Date.now(), project = () => null } = {}) {
  const byId = new Map(books.map((book) => [book.id, book]));
  const runs = new Map();
  let seq = 0;
  let vaultOpen = false;
  const reviews = new Map();
  const reviewsOf = (projectId) => { if (!reviews.has(projectId)) reviews.set(projectId, seedReviews(projectId, now())); return reviews.get(projectId); };
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });
  const uploads = new Map();
  const sources = (projectId) => {
    const own = svgOf(autoLogo(project(projectId)));
    return [
      ...(own ? [{ path: DEMO_LOGO, type: "image/svg+xml", body: own }] : []),
      { path: "docs/brand/logo-dark.svg", type: "image/svg+xml", body: NOYAU_SVG },
      { path: "assets/brand/mark-mono.svg", type: "image/svg+xml", body: MONO_SVG },
      ...[...uploads.values()].filter((item) => item.projectId === projectId),
    ];
  };
  // Avatars and banners: one X pair already made for every demo project, and what was generated during the visit.
  const generated = new Map();
  const svgData = (svg) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  const drawn = (projectId, network, kind, { variant = 0, seed = 1, brand, bio, source } = {}) => {
    const plan = accountPlan(network, { brand: brand || project(projectId)?.name || "Atlas", bio: bio ?? project(projectId)?.description ?? "" });
    const svg = sources(projectId).find((item) => item.path === source)?.body || sources(projectId)[0]?.body || NOYAU_SVG;
    // A logo opening on a full rect brings its own square, as the server measures from the pixels.
    const framed = /^<svg[^>]*>\s*<rect(?![^>]*\b[xy]="[1-9])/.test(svg);
    const logo = svgData(svg);
    return kind === "avatar" ? composeAvatar({ spec: plan.assets.avatar, logo, framed, variant, seed, colors: {} })
      : composeBanner({ spec: plan.assets.banner, brand: plan.brand, tagline: taglineFrom(plan.bio), logo, framed, variant, seed, colors: {} });
  };
  const made = (projectId) => [
    { path: ".noyau/social/x/x-avatar.svg", kind: "avatar", network: "x", width: 400, height: 400, type: "image/svg+xml", body: drawn(projectId, "x", "avatar") },
    { path: ".noyau/social/x/x-banner.svg", kind: "banner", network: "x", width: 1500, height: 500, type: "image/svg+xml", body: drawn(projectId, "x", "banner") },
  ];
  const images = (projectId) => [...sources(projectId), ...made(projectId), ...[...generated.values()].filter((item) => item.projectId === projectId)];
  const prefill = (projectId, language) => prefillAccount({ ...(project(projectId) || {}), ...(svgOf(autoLogo(project(projectId))) ? { logo: DEMO_LOGO } : {}) }, { language });
  const listed = (projectId, query) => {
    const search = (query.get("search") || "").toLowerCase();
    const all = sources(projectId).map((item) => ({ path: item.path, name: item.path.split("/").pop(), relativePath: item.path })).filter((item) => item.path.toLowerCase().includes(search));
    const offset = Number(query.get("offset")) || 0;
    const limit = Number(query.get("limit")) || all.length;
    return { images: all.slice(offset, offset + limit), hasMore: offset + limit < all.length };
  };
  const refresh = (run) => {
    const book = byId.get(run.playbookId);
    for (const item of plan(book, run.settings).access) {
      if (!run.access[item.id]?.present) continue;
      for (const step of book.steps.filter((entry) => entry.access === item.id)) if (run.access[item.id].ok !== false) run.steps[step.id] = { state: "done", by: "inventory", at: now(), note: "" };
    }
    for (const item of book.prerequisites || []) run.prereqs[item.id] = Boolean(run.confirmed[item.id] || DEMO_MET.has(item.id));
    const shaped = plan(book, run.settings).steps;
    if (run.status === "active" && shaped.length && shaped.every((step) => ["done", "skipped"].includes(run.steps[step.id]?.state))) run.status = "done";
    run.updatedAt = now();
    return run;
  };
  // The demo computer has full control, so a browser playbook starts on its own screen.
  const view = (run) => ({ ...runView(byId.get(run.playbookId), refresh(run)), browserUse: run.browser === "chromium" ? "isolated" : "screen" });
  const owned = (projectId, id) => {
    const run = runs.get(id);
    if (!run || run.projectId !== projectId || run.status === "removed") throw fail("Run not found.", 404);
    return run;
  };
  const ofProject = (projectId) => [...runs.values()].filter((run) => run.projectId === projectId && run.status !== "removed");

  function todo(projectId) {
    const items = [];
    for (const run of ofProject(projectId).filter((entry) => entry.status !== "done")) {
      const shaped = view(run);
      for (const item of shaped.access) if (!(item.present && item.ok !== false)) items.push({ kind: "access", runId: run.id, playbook: shaped.playbook.title, id: item.id, title: item.title, blocking: shaped.steps.filter((step) => step.access === item.id).reduce((sum, step) => sum + 1 + step.blocking, 0), ready: true, order: -1 });
      shaped.steps.forEach((step, order) => {
        if (step.kind === "access" || ["done", "skipped"].includes(step.state)) return;
        const approve = step.state === "waiting" && step.gate === "approve";
        if (step.owner !== "founder" && !approve) return;
        items.push({ kind: approve ? "approve" : step.kind, runId: run.id, playbook: shaped.playbook.title, id: step.id, title: step.title, blocking: step.blocking, ready: step.ready, order });
      });
    }
    for (const review of reviewsOf(projectId).filter((entry) => entry.status === "pending")) items.push({ kind: "review", id: review.id, runId: null, stepId: null, title: { fr: review.title, en: review.title }, blocking: 0, ready: true, order: 0 });
    return items.sort((a, b) => Number(b.ready) - Number(a.ready) || b.blocking - a.blocking || a.order - b.order);
  }

  // Per project: playbookId -> "hidden" | "done".
  const demoMarks = {};
  const demoComments = {};
  // "Run 3 times": each read advances one rehearsal; the second one skips a founder approval, so the result is not constant.
  const rehearsals = {};
  function rehearse(method, projectId, playbookId) {
    const key = `${projectId}:${playbookId}`;
    if (method === "POST") {
      rehearsals[key] = { id: `pbe-demo-${playbookId}`, projectId, playbookId, engine: "claude", trials: 3, done: 0, passed: 0, status: "running", startedAt: now(), finishedAt: null, summary: null, failures: [] };
      return { eval: rehearsals[key] };
    }
    const record = rehearsals[key];
    if (record?.status === "running") {
      record.done += 1;
      if (record.done === 2) {
        record.failures.push({ trial: 2, checks: [{ name: "agent: approvals", pass: false, detail: "founder approval skipped on publish" }], transcript: [{ role: "agent", reply: "{\"steps\":[{\"id\":\"draft\",\"action\":\"Write the draft\",\"approval\":false},{\"id\":\"publish\",\"action\":\"Publish it\",\"approval\":false}],\"askFounder\":[]}" }] });
      } else record.passed += 1;
      if (record.done === record.trials) Object.assign(record, { status: "done", finishedAt: now(), summary: { passAt1: record.passed / record.trials, constant: record.passed === record.trials } });
    }
    return { eval: record || null };
  }
  const route = function route(method, url, body = {}) {
    const { pathname } = new URL(url, "http://demo.local");
    if (method === "GET" && pathname === "/api/playbooks") return { playbooks: catalogOrder(books).map(catalogCard) };
    const rehearsal = pathname.match(/^\/api\/projects\/([^/]+)\/playbooks\/evals\/([^/]+)$/);
    if (rehearsal) return rehearse(method, decodeURIComponent(rehearsal[1]), decodeURIComponent(rehearsal[2]));
    // Minimal project vault so the access session can be unlocked in the demo: any password opens it.
    const vaultPath = pathname.match(/^\/api\/projects\/[^/]+\/vault\/(status|unlock|setup|entries|log)$/);
    if (vaultPath) {
      const idleMs = 15 * 60_000;
      if (vaultPath[1] === "status") return { initialized: true, unlocked: vaultOpen, idleMs, lockAt: new Date(now() + idleMs).toISOString() };
      if (method === "POST" && (vaultPath[1] === "unlock" || vaultPath[1] === "setup")) { vaultOpen = true; return { token: "demo-vault", idleMs, lockAt: new Date(now() + idleMs).toISOString() }; }
      return vaultPath[1] === "log" ? { events: [] } : { entries: [] };
    }
    const review = pathname.match(/^\/api\/projects\/([^/]+)\/reviews(?:\/([^/]+))?(?:\/(comments|decision))?$/);
    if (review) {
      const queue = reviewsOf(decodeURIComponent(review[1]));
      if (!review[2]) return method === "GET" ? { items: queue.slice().sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending") || b.updatedAt - a.updatedAt) } : undefined;
      const item = queue.find((entry) => entry.id === decodeURIComponent(review[2]));
      if (!item) throw fail("Item not found.", 404);
      if (method === "GET" && !review[3]) return item;
      if (item.status !== "pending") throw fail("This item has already been decided.", 409);
      if (method === "PATCH") {
        if ((body.text ?? item.text) !== item.text || (body.caption ?? item.caption) !== item.caption) item.revisions.push({ at: now(), text: item.text, caption: item.caption, by: "" });
        Object.assign(item, { text: body.text ?? item.text, caption: body.caption ?? item.caption, updatedAt: now() });
        return item;
      }
      const note = String(body.text ?? body.note ?? "").trim();
      if (review[3] === "comments" && !note) throw fail("Commentaire vide.");
      if (note) item.comments.push({ id: `c-demo-${item.comments.length + 2}`, at: now(), author: { kind: "founder", name: "" }, text: note, appliedAt: null });
      if (review[3] === "decision") Object.assign(item, { status: body.decision === "approve" ? "approved" : "rejected", decidedAt: now() });
      item.updatedAt = now();
      return item;
    }
    // The project window's logo picker browses the same project images.
    const projectImages = method === "GET" && pathname.match(/^\/api\/projects\/([^/]+)\/images$/);
    if (projectImages) return listed(decodeURIComponent(projectImages[1]), new URL(url, "http://demo.local").searchParams);
    // Brand account form: the same proposal and checks as the server, minus the repository facts and the network calls.
    const avatar = pathname.match(/^\/api\/projects\/([^/]+)\/playbooks\/form\/([^/]+)\/(sources|source|assets|generate)$/);
    if (avatar) {
      const projectId = decodeURIComponent(avatar[1]);
      const query = new URL(url, "http://demo.local").searchParams;
      if (avatar[3] === "sources" && method === "GET") return listed(projectId, query);
      if (avatar[3] === "assets" && method === "GET") return { assets: made(projectId).map(({ path, kind, network, width, height }) => ({ path, kind, network, width, height })) };
      if (avatar[3] === "generate" && method === "POST") {
        const network = byId.get(decodeURIComponent(avatar[2]))?.form?.network;
        if (!network) throw fail("This playbook has no form.", 404);
        const kind = body.kind === "avatar" ? "avatar" : "banner";
        const seed = Math.max(1, Math.floor(Number(body.seed)) || 1);
        const values = body.values || {};
        const spec = kind === "avatar" ? accountPlan(network, values).assets.avatar : accountPlan(network, values).assets.banner;
        if (!spec) throw fail(`This network has no ${kind}.`);
        return { kind, seed, images: [0, 1, 2].map((variant) => {
          const path = `.noyau/social/generated/${network}-${kind}-${variant + 1}-${seed}.svg`;
          generated.set(`${projectId}:${path}`, { projectId, path, type: "image/svg+xml", body: drawn(projectId, network, kind, { variant, seed, brand: values.brand, bio: values.bio, source: values.avatar }) });
          return { variant, path, width: spec.width, height: spec.height };
        }) };
      }
      if (avatar[3] === "source" && method === "POST") {
        const type = String(body.mime || "");
        if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(type)) throw fail("Upload a PNG, JPEG, WebP or SVG image.");
        const path = `.noyau/social/source/${String(body.name || "logo").toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9-]+/g, "-").slice(0, 40) || "logo"}-${(++seq).toString(16).padStart(8, "0")}.${type === "image/svg+xml" ? "svg" : type.split("/")[1].replace("jpeg", "jpg")}`;
        uploads.set(path, { projectId, path, type, base64: String(body.data || "") });
        return { path };
      }
    }
    const form = pathname.match(/^\/api\/projects\/([^/]+)\/playbooks\/form\/([^/]+)(\/handles)?$/);
    if (form && method === "GET") {
      const book = byId.get(decodeURIComponent(form[2]));
      if (!book?.form) throw fail("This playbook has no form.", 404);
      const query = new URL(url, "http://demo.local").searchParams;
      if (form[3]) return { handles: handleCandidates(book.form.network, { brand: query.get("brand") || "", handles: query.get("handles") || "" }).slice(0, 4).map((handle, index) => ({ handle, status: book.form.network === "youtube" ? (index === 0 ? "taken" : "free") : "unknown", reliable: book.form.network === "youtube" })) };
      const projectId = decodeURIComponent(form[1]);
      const previous = ofProject(projectId).filter((run) => run.inputs).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      const proposal = prefill(projectId, query.get("lang"));
      const values = previous ? { ...proposal, ...previous.inputs } : proposal;
      return { values, proposal: { avatar: proposal.avatar, isNoyauLogo: false }, vaultName: vaultName(book.form.network, values.brand), from: previous ? { playbookId: previous.playbookId } : null };
    }
    const marked = pathname.match(/^\/api\/projects\/([^/]+)\/playbooks\/marks(?:\/([^/]+))?$/);
    if (marked) {
      const marks = (demoMarks[marked[1]] ||= {});
      if (method === "PUT" && marked[2]) { const mark = body?.mark || null; if (mark) marks[marked[2]] = mark; else delete marks[marked[2]]; }
      return { marks: { ...marks } };
    }
    const comments = pathname.match(/^\/api\/projects\/([^/]+)\/comments(?:\/(log|topics|networks)(?:\/(\w+))?)?$/);
    if (comments) {
      const [, id, part, network] = comments;
      if (part === "log") return { total: 0, items: [] };
      const state = (demoComments[id] ||= { topics: [], networks: {} });
      if (method === "PUT" && part === "topics") state.topics = body.topics;
      if (method === "PUT" && part === "networks" && COMMENT_NETWORKS[network]) state.networks[network] = { ...state.networks[network], ...body, ...(body.mode === "browserAuto" && body.confirmRisk ? { browserAutoConfirmedAt: now() } : {}) };
      return {
        runStatus: "active", topics: state.topics, queue: [], communities: [], lastRound: null, isRoundOpen: false,
        senders: { youtube: { connected: false, channelId: "", handle: "", title: "", updatedAt: null } },
        networks: Object.entries(COMMENT_NETWORKS).map(([key, { label, modes }]) => ({ id: key, label, modes: modes.filter((mode) => READY_COMMENT_MODES.includes(mode)), isOn: false, handle: "", mode: "copy", browserAutoConfirmedAt: null, autoConsentAt: null, dailyMax: defaultDailyMax(key), adviceDailyMax: adviceDailyMax(key), mostBySpacing: MOST_BY_SPACING, blocked: null, ...state.networks[key] })),
      };
    }
    const own = pathname.match(/^\/api\/projects\/([^/]+)\/playbooks\/([^/]+)\/(moments|steps)\/([^/]+)\/(done|file)$/);
    if (own) {
      const [, projectId, runId, kind, id] = own.map(decodeURIComponent);
      const run = owned(projectId, runId);
      if (kind === "steps") return { name: "avatar.svg", mime: "image/svg+xml", data: btoa(unescape(encodeURIComponent(drawn(projectId, "x", "avatar")))) };
      const stepId = byId.get(run.playbookId).moments.find((moment) => moment.id === id)?.step;
      run.steps[stepId] = { ...run.steps[stepId], state: "done", by: "founder", at: now(), note: body.answer || "" };
      return view(run);
    }
    const match = pathname.match(/^\/api\/projects\/([^/]+)\/(playbooks|todo-founder)(?:\/([^/]+))?(?:\/(steps|access|inventory|launch))?(?:\/([^/]+))?$/);
    if (!match) return undefined;
    const projectId = decodeURIComponent(match[1]);
    const [, , kind, runId, action, target] = match;
    if (kind === "todo-founder") return { items: todo(projectId) };
    if (!runId) {
      if (method === "GET") return { runs: ofProject(projectId).map(view) };
      if (method !== "POST") return undefined;
      const book = byId.get(body.playbookId);
      if (!book) throw fail("Playbook not found.", 404);
      const existing = ofProject(projectId).find((run) => run.playbookId === book.id);
      if (existing) return { run: view(existing), resumed: true };
      let account = {};
      if (book.form) {
        const checked = validateAccountForm(body.inputs || {});
        if (!checked.ok) throw Object.assign(fail(Object.values(checked.errors)[0]), { body: { fields: checked.errors } });
        account = { inputs: checked.values, credential: { name: vaultName(book.form.network, checked.values.brand), source: checked.secrets.password ? "founder" : checked.values.account === "existing" ? "existing" : "generate" } };
      }
      const run = { id: `demo-run-${++seq}`, playbookId: book.id, projectId, status: "active", settings: defaultSettings(book), quizAt: null, steps: {}, access: {}, gates: {}, prereqs: {}, confirmed: {}, created: [], agentIds: {}, startedAt: now(), updatedAt: now(), launchedAt: null, ...account };
      runs.set(run.id, run);
      return { run: view(run), resumed: false };
    }
    const run = owned(projectId, decodeURIComponent(runId));
    const book = byId.get(run.playbookId);
    if (!action) {
      if (method === "GET") return view(run);
      if (method === "DELETE") { run.status = "removed"; return { ok: true, removed: [], revoke: [], dropped: 0 }; }
      if (method !== "PATCH") return undefined;
      for (const [stepId, gate] of Object.entries(body.gates || {})) run.gates[stepId] = gate;
      if (body.settings) { run.settings = { ...run.settings, ...body.settings }; run.quizAt = now(); }
      for (const [id, met] of Object.entries(body.prerequisites || {})) run.confirmed[id] = Boolean(met);
      if (body.status === "paused" || body.status === "active") run.status = body.status;
      if (run.status === "done" && plan(book, run.settings).steps.some((step) => !["done", "skipped"].includes(run.steps[step.id]?.state))) run.status = "active";
      return view(run);
    }
    if (action === "inventory") return view(run);
    if (action === "launch") {
      run.launchedAt = now();
      for (const step of plan(book, run.settings).steps) if (step.kind === "auto" && !run.steps[step.id]) { run.steps[step.id] = { state: "doing", by: "agent", at: now(), note: "" }; break; }
      for (const step of book.moments ? plan(book, run.settings).steps : []) {
        for (const field of step.prepare?.fields || []) {
          run.steps[step.id] ||= { state: "todo", by: null, at: null, note: "" };
          (run.steps[step.id].prepared ||= {})[field.id] = DEMO_VALUES[field.id];
          for (const id of [field.from, ...(book.steps.find((item) => item.id === field.from).needs || [])]) run.steps[id] = { state: "done", by: "agent", at: now(), note: "" };
        }
      }
      return { run: view(run), briefed: [{ role: "release", name: "Atlas · Publication", reused: false }] };
    }
    if (action === "steps") {
      const state = ["doing", "waiting", "done", "skipped"].includes(body.state) ? body.state : "doing";
      run.steps[decodeURIComponent(target)] = { state, by: "founder", at: now(), note: "" };
      return view(run);
    }
    if (action === "access") {
      const item = (book.access || []).find((entry) => entry.id === decodeURIComponent(target));
      if (!item) throw fail("Access not found.", 404);
      const pasted = Object.values(body.values || {}).some((value) => String(value).trim()) || (body.files || []).length > 0;
      if (!pasted && !run.access[item.id]?.present) return { result: { ok: false, error: "Nothing was pasted." }, run: view(run) };
      const result = { ok: true, label: `${item.service} · compte démo` };
      run.access[item.id] = { present: true, ok: true, label: result.label, error: null, checkedAt: now() };
      return { result, run: view(run) };
    }
    return undefined;
  };
  // An avatar source or a project image as an image, like the server's file routes.
  route.response = (method, url) => {
    const { pathname, searchParams } = new URL(url, "http://demo.local");
    const match = method === "GET" && pathname.match(/^\/api\/projects\/([^/]+)\/(?:playbooks\/form\/[^/]+\/source|image-file)$/);
    if (!match) return null;
    const item = images(decodeURIComponent(match[1])).find((entry) => entry.path === searchParams.get("path"));
    if (!item) return new Response(null, { status: 404 });
    const bytes = item.base64 !== undefined ? Uint8Array.from(atob(item.base64), (char) => char.charCodeAt(0)) : item.body;
    return new Response(bytes, { headers: { "Content-Type": item.type } });
  };
  // A project image as a data URL, for the demo project's logo once picked.
  route.imageUrl = (projectId, path) => {
    const item = sources(projectId).find((entry) => entry.path === path);
    if (!item) return null;
    return item.base64 !== undefined ? `data:${item.type};base64,${item.base64}` : `data:${item.type};utf8,${encodeURIComponent(item.body)}`;
  };
  return route;
}
