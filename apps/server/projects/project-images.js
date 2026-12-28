// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SVG_SANDBOX } from "../http/headers.js";
import { logoThumbnail } from "../logo-thumbnail.js";
import { IMAGE_EXTENSIONS } from "../project-logo.js";
import { insidePath } from "../real-path.js";
import { sendConfined } from "../safe-file.js";

// Images of a project: its folder plus its agents' folders, so the whole team shares the same logo.
export class ProjectImages {
  constructor({ projects, store, profileService, projectLogos, dataDir, workspaceRoot, appRoot = null }) {
    Object.assign(this, { projects, store, profileService, projectLogos, dataDir, workspaceRoot, appRoot });
  }

  roots(projectId) {
    const project = this.projects.get(projectId);
    if (!project) return [];
    // An agent started in a broad folder (home, workspace, /) would expose every image under it to the project's readers.
    const broad = (dir) => [os.homedir(), this.workspaceRoot, this.dataDir].some((base) => insidePath(base, dir));
    // Noyau's own program, where an agent of a project without a folder starts: its files say nothing of the project.
    const isApp = (dir) => Boolean(this.appRoot) && (insidePath(dir, this.appRoot) || insidePath(this.appRoot, dir));
    const roots = [
      project.rootPath,
      ...Object.values(this.store.all()).filter((session) => session.projectId === projectId && session.cwd && !broad(path.resolve(session.cwd)) && !isApp(path.resolve(session.cwd))).map((session) => session.cwd),
    ].filter(Boolean);
    return [...new Set(roots.map((root) => path.resolve(root)))];
  }

  // Where a logo may live: the project's roots, plus the logo an admin owner picked anywhere.
  logoRoots(projectId, file) {
    const project = this.projects.get(projectId);
    if (project?.logoPath && file === project.logoPath && this.profileService.isAdmin(project.profileId)) return null;
    return this.roots(projectId);
  }

  // The logo somebody picked for the project, if its file is still there.
  async chosenLogo(projectId) {
    const file = this.projects.get(projectId)?.logoPath;
    if (!file || !IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase())) return null;
    const stat = await fs.stat(file).catch(() => null);
    return stat?.isFile() ? file : null;
  }

  // An explicit logo wins; otherwise the first logo found in the project's roots.
  async logoFile(projectId) {
    if (!this.projects.get(projectId)) return null;
    const chosen = await this.chosenLogo(projectId);
    if (chosen) return chosen;
    for (const root of this.roots(projectId)) {
      const file = await this.projectLogos.find(root).catch(() => null);
      if (file) return file;
    }
    return null;
  }

  // Sends a logo confined to the given roots (realpath, against links planted by an agent), SVG sandboxed.
  async sendLogo(response, file, roots, { svg = true } = {}) {
    const real = file ? await fs.realpath(file).catch(() => null) : null;
    const realRoots = roots ? await Promise.all(roots.filter(Boolean).map((dir) => fs.realpath(dir).catch(() => path.resolve(dir)))) : null;
    const confined = real && IMAGE_EXTENSIONS.has(path.extname(real).toLowerCase()) && (!realRoots || realRoots.some((dir) => insidePath(real, dir) && real !== dir));
    if (!confined) return false;
    // The check above can race a link swapped in by an agent: the bytes are read only from a descriptor confined to the same roots.
    const allowed = realRoots || [path.dirname(real)];
    if (path.extname(real).toLowerCase() === ".svg") {
      if (!svg) return false;
      response.setHeader("Content-Security-Policy", SVG_SANDBOX);
      await sendConfined(response.req, response, real, allowed, { type: "image/svg+xml" });
      return true;
    }
    const thumbnail = await logoThumbnail(real, path.join(this.dataDir, "logo-thumbs"), { roots: allowed });
    if (!thumbnail) return false;
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.sendFile(thumbnail, { dotfiles: "allow" });
    return true;
  }
}
