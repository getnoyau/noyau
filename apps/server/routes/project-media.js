// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { createRouter } from "./router.js";
import { SVG_SANDBOX } from "../http/headers.js";
import { IMAGE_EXTENSIONS } from "../project-logo.js";
import { sendConfined } from "../safe-file.js";
import { PROJECT_PATTERN } from "../projects/project-id.js";
import { readDesignBible, readDesignBibleImage } from "../projects/design-bible.js";
import { readBrandFile, readProjectBrand } from "../projects/project-brand.js";
import { readPluginData } from "../projects/plugin-data.js";
import { findProjectLinks, linkHosts, withProvenProfiles } from "../projects/project-links.js";

const DEFAULT_IMAGE_PAGE_SIZE = 30;

export function projectMediaRoutes({ projectMediaFiles, projectImages, projectLogos, projectVisible, projects, provenProfiles = () => [] }) {
  const router = createRouter();
  router.get("/api/projects/:id/logo", async (request, response, next) => {
    try {
      const project = projects.get(request.params.id);
      if (!project || !projectVisible(request.profile.id, request.params.id)) return response.status(404).end();
      const file = await projectImages.logoFile(request.params.id);
      // No logo is not an error: 204, without noise in the browser console.
      if (!file) return response.status(204).end();
      // Revalidated each time (304 when unchanged): a logo found in the repository changes without the project changing.
      response.setHeader("Cache-Control", "private, no-cache");
      response.vary("Cookie"); response.vary("Authorization");
      if (!await projectImages.sendLogo(response, file, projectImages.logoRoots(request.params.id, file))) response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/projects/:id/images", async (request, response, next) => {
    try {
      if (!PROJECT_PATTERN.test(request.params.id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const project = projects.get(request.params.id);
      if (!project || !projectVisible(request.profile.id, request.params.id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const roots = projectImages.roots(request.params.id);
      const offset = Number(request.query.offset) || 0;
      const limit = Number(request.query.limit) || DEFAULT_IMAGE_PAGE_SIZE;
      const search = String(request.query.search || "");
      const result = await projectLogos.list(roots, { offset, limit, search });
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  // Links to the given sites found in the project's folders, and the profiles its own playbooks proved, for plugins granted projects:links.
  router.get("/api/projects/:id/links", async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!PROJECT_PATTERN.test(id) || !projects.get(id) || !projectVisible(request.profile.id, id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const hosts = linkHosts(request.query.hosts);
      response.json(withProvenProfiles(await findProjectLinks(projectImages.roots(id), hosts), provenProfiles(id), hosts));
    } catch (error) {
      next(error);
    }
  });

  // Colours, fonts, logos and brand documents of the project's folders, for plugins granted projects:brand.
  router.get("/api/projects/:id/brand", async (request, response, next) => {
    try {
      const { id } = request.params;
      const project = PROJECT_PATTERN.test(id) && projectVisible(request.profile.id, id) ? projects.get(id) : null;
      if (!project) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const file = await projectImages.chosenLogo(id);
      const logo = file ? { file, roots: projectImages.logoRoots(id, file) || [path.dirname(file)] } : null;
      response.json(await readProjectBrand(projectImages.roots(id), { name: project.name, logo }));
    } catch (error) {
      next(error);
    }
  });

  // The original of an image the brand lists, as a data URL, for plugins granted projects:brand.
  router.get("/api/projects/:id/brand-file", async (request, response, next) => {
    try {
      const { id } = request.params;
      const project = PROJECT_PATTERN.test(id) && projectVisible(request.profile.id, id) ? projects.get(id) : null;
      if (!project) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const chosen = await projectImages.chosenLogo(id);
      const logo = chosen ? { file: chosen, roots: projectImages.logoRoots(id, chosen) || [path.dirname(chosen)] } : null;
      const found = await readBrandFile(projectImages.roots(id), { name: project.name, logo, file: String(request.query.file || "") });
      if (!found) throw Object.assign(new Error("This image is not one of the project's brand images."), { statusCode: 404 });
      response.json(found);
    } catch (error) {
      next(error);
    }
  });

  // docs/design-bible.md and the images it cites, for plugins granted projects:brand.
  const bible = (read) => async (request, response, next) => {
    try {
      const { id } = request.params;
      if (!PROJECT_PATTERN.test(id) || !projects.get(id) || !projectVisible(request.profile.id, id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      response.json(await read(projectImages.roots(id), request.query));
    } catch (error) {
      next(error);
    }
  };
  router.get("/api/projects/:id/design-bible", bible((roots) => readDesignBible(roots)));
  router.get("/api/projects/:id/design-bible-image", bible((roots, { source, width }) => readDesignBibleImage(roots, { source: String(source || ""), width: Number(width) || undefined })));

  // Images and videos of the project's shared Files, for plugins granted projects:files. The account's access is checked there.
  const media = (read) => async (request, response, next) => {
    try { response.json(await read(request.params.id, request.profile.id, request.query)); } catch (error) { next(error); }
  };
  router.get("/api/projects/:id/media-files", media((id, viewer, { search, offset, limit }) => projectMediaFiles.list(id, viewer, { search: String(search || ""), offset, limit })));
  router.get("/api/projects/:id/media-file-thumbnail", media((id, viewer, { name }) => projectMediaFiles.thumbnail(id, viewer, String(name || ""))));

  // The data file the project's agents write for a plugin granted projects:data.
  router.get("/api/projects/:id/plugin-data/:plugin", async (request, response, next) => {
    try {
      const { id, plugin } = request.params;
      if (!PROJECT_PATTERN.test(id) || !projects.get(id) || !projectVisible(request.profile.id, id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      response.json(await readPluginData(projectImages.roots(id), plugin));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/projects/:id/image-file", async (request, response, next) => {
    try {
      if (!PROJECT_PATTERN.test(request.params.id)) return response.status(404).end();
      const project = projects.get(request.params.id);
      if (!project || !projectVisible(request.profile.id, request.params.id)) return response.status(404).end();
      const requestedPath = String(request.query.path || "");
      if (!requestedPath) return response.status(400).end();
      // realpath on both sides: a symbolic link in the repository does not lead out of the project.
      const filePath = await fs.realpath(path.resolve(requestedPath)).catch(() => null);
      if (!filePath) return response.status(404).end();
      const roots = await Promise.all(projectImages.roots(request.params.id).map((root) => fs.realpath(root).catch(() => root)));
      const isAllowed = roots.some((root) => {
        const rel = path.relative(root, filePath);
        return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
      });
      if (!isAllowed) return response.status(403).end();
      const ext = path.extname(filePath).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) return response.status(403).end();
      // Revalidated each time (304 when unchanged): a logo found in the repository changes without the project changing.
      response.setHeader("Cache-Control", "private, no-cache");
      if (ext === ".svg") response.setHeader("Content-Security-Policy", SVG_SANDBOX);
      await sendConfined(request, response, filePath, roots, { type: ext });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
