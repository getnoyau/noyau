// SPDX-License-Identifier: AGPL-3.0-only
// Starter packs (docs/skills-catalogue.md): a project kind preselects certified skills, a permission preset, the finish
// rules its stack suggests (project-stack.js) and the second AI review. Everything is optional and applied in one call.
import fs from "node:fs/promises";
import path from "node:path";
import { REVIEW_RULES_FILE } from "./pr-review.js";
import { PROJECT_KINDS } from "./skills-certification.js";
import { detectProjectStack, guardrailPack } from "./project-stack.js";
import { createRouter } from "./routes/router.js";

const MOBILE_DEPS = ["react-native", "expo", "@capacitor/core", "@ionic/react", "@ionic/angular"];
const SITE_DEPS = ["astro", "@11ty/eleventy", "gatsby", "vitepress", "docusaurus", "@docusaurus/core", "hexo"];
const APP_DEPS = ["react", "vue", "svelte", "@angular/core", "next", "nuxt", "solid-js", "preact", "@sveltejs/kit"];
const API_DEPS = ["express", "fastify", "koa", "@nestjs/core", "hono", "@hapi/hapi"];
const REVIEW_RULES_SKILL = "review-rules";
const SITE_FILES = ["hugo.toml", "_config.yml", "mkdocs.yml", "index.html"];

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const exists = (dir, name) => fs.access(path.join(dir, name)).then(() => true, () => false);

/** The kind a project most likely is, from what sits at its root; "non-code" when nothing says code. */
export async function suggestKind(dir, stacks = []) {
  if (!dir) return "non-code";
  const manifest = await fs.readFile(path.join(dir, "package.json"), "utf8").then(JSON.parse, () => null);
  const deps = new Set(Object.keys({ ...(manifest?.dependencies || {}), ...(manifest?.devDependencies || {}) }));
  const has = (list) => list.some((name) => deps.has(name));
  if (has(MOBILE_DEPS) || await exists(dir, "pubspec.yaml") || (await exists(dir, "android") && await exists(dir, "ios"))) return "mobile";
  if (has(SITE_DEPS)) return "website";
  if (has(APP_DEPS) || stacks.includes("php")) return "web-app";
  if (has(API_DEPS)) return "api";
  if (stacks.includes("node")) return "scripts";
  if (stacks.length) return "api";
  if ((await Promise.all(SITE_FILES.map((name) => exists(dir, name)))).some(Boolean)) return "website";
  return "non-code";
}

/** The pack proposed for a kind: the catalogue's skills and settings, with finish rules from the stack. */
export function packFor(index, kind, stack) {
  const pack = index.packs[kind] || { skills: [], preset: "", review: "" };
  return { kind, skills: pack.skills, preset: pack.preset || null, review: pack.review || null, stacks: stack.stacks, finishRules: stack.finishRules };
}

/**
 * Writes the signed REVIEW.md template at the project's root, unless one is there: "written", "kept" or "no-folder".
 * "wx" also refuses a symlink, so a planted one cannot send the write elsewhere.
 */
export async function writeReviewRules(root, certified) {
  if (!root) return "no-folder";
  const template = await certified.fileOf(REVIEW_RULES_SKILL, REVIEW_RULES_FILE);
  try { await fs.writeFile(path.join(root, REVIEW_RULES_FILE), template, { flag: "wx" }); return "written"; }
  catch (error) { if (error.code === "EEXIST") return "kept"; throw error; }
}

/**
 * GET/POST /api/projects/:id/starter-pack. Owner only, from the interface (guardrails bind the project's agents).
 * projectRoot(project) -> folder or null; certified = CertifiedSkills.
 */
export function starterPackRoutes({ projects, projectInput, projectPayload, assertProjectOwned, forbidden, projectRoot, certified }) {
  const router = createRouter();
  const owned = (request) => {
    if (request.agentSessionId || request.apiTokenId) throw forbidden("Only the project owner can apply a starter pack, from Noyau.");
    assertProjectOwned(request.profile.id, request.params.id);
    const project = projects.get(request.params.id);
    if (!project) throw fail("Project not found.", 404);
    return project;
  };
  const stackOf = async (project) => {
    const root = projectRoot(project);
    const stack = root ? await detectProjectStack(root).catch(() => ({ stacks: [], finishRules: null })) : { stacks: [], finishRules: null };
    return { root, stack };
  };

  // What the project form offers before the project exists: kinds, packs and the skills they name.
  router.get("/api/starter-packs", async (_request, response, next) => {
    try {
      const index = await certified.catalogue();
      const names = new Set(Object.values(index.packs).flatMap((pack) => pack.skills));
      const skills = [...names].map((id) => ({ id, title: index.skills[id].title, description: index.skills[id].description }));
      response.json({ kinds: PROJECT_KINDS, packs: index.packs, skills });
    } catch (error) { next(error); }
  });

  router.get("/api/projects/:id/starter-pack", async (request, response, next) => {
    try {
      const project = owned(request);
      const { root, stack } = await stackOf(project);
      const index = await certified.catalogue();
      const suggested = await suggestKind(root, stack.stacks);
      const kind = PROJECT_KINDS.includes(request.query.kind) ? request.query.kind : suggested;
      response.set("Cache-Control", "no-store").json({ kinds: PROJECT_KINDS, suggested, pack: packFor(index, kind, stack), hasReviewRules: Boolean(root) && await exists(root, REVIEW_RULES_FILE), installed: await certified.installed(`project:${request.params.id}`).catch(() => ({})) });
    } catch (error) { next(error); }
  });

  // Body: { skills: [ids], preset, review, rules: true, reviewRules: true } — each part is optional; rules: true applies the
  // detected finish rules, reviewRules: true adds REVIEW.md when the project has none.
  router.post("/api/projects/:id/starter-pack", async (request, response, next) => {
    try {
      const previous = owned(request);
      const body = request.body || {};
      const { root, stack } = await stackOf(previous);
      const fields = guardrailPack({ preset: body.preset, review: body.review, rules: body.rules === true ? stack.finishRules : undefined });
      let project = previous;
      if (Object.keys(fields).length) {
        project = await projectInput(fields, previous, { projectId: request.params.id });
        await projects.set(request.params.id, project);
      }
      const ids = Array.isArray(body.skills) ? body.skills.slice(0, 30).map(String) : [];
      const results = ids.length ? await certified.enableMany(`project:${request.params.id}`, ids, { author: { addedBy: request.profile.id || "", addedByName: request.profile.name || "" } }) : [];
      if (body.reviewRules === true) {
        const id = REVIEW_RULES_FILE;
        results.push(await writeReviewRules(root, certified).then((state) => (state === "no-folder" ? { id, ok: false, error: "The project has no folder yet." } : { id, ok: true, state }), (error) => ({ id, ok: false, error: error.message })));
      }
      response.json({ project: projectPayload(request.params.id, project, request.profile.id), applied: Object.keys(fields), results });
    } catch (error) { next(error); }
  });
  return router;
}
