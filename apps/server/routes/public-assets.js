// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { MIN_NATIVE_APP } from "../../../packages/shared/native-compat.js";
import { iosInstallManifest, verifyProjectFileGrant } from "../build-grant.js";
import { sendStoredFile } from "../http/send-stored-file.js";
import { assistantIcon } from "../sessions/assistants.js";
import { validSessionId } from "../tmux.js";
import { createRouter } from "./router.js";

const DEFAULT_SOURCE_URL = "https://github.com/getnoyau/noyau";
const NOTIFICATION_ICON_CACHE_CONTROL = "public, max-age=300";

// Per-profile PWA manifest colors so each account installs its own branded app on mobile.
const MANIFEST_COLORS = { noyau: "#080b0a", "moving-castle": "#0f1119" };
const SHARE_TARGET = {
  action: "/share-target",
  method: "POST",
  enctype: "multipart/form-data",
  params: {
    title: "title",
    text: "text",
    url: "url",
    files: [{ name: "files", accept: ["*/*"] }],
  },
};

// Public/unauthenticated endpoints: background alert polling, CA cert, version, PWA manifest, signed downloads, and notification icons.
export function publicAssetRoutes({
  appVersion,
  backgroundAlerts,
  buildGrantSecret,
  clientVersion,
  clientVersionEntry,
  easyAuthority = async () => null,
  fileAccess,
  grantedBuild,
  isStranger = () => false,
  httpsOrigin,
  primaryProfileId,
  profileService,
  projectFilesService,
  projectImages,
  projectLogos,
  root,
  store,
}) {
  const router = createRouter();

  router.get("/api/mobile/background-alerts/poll", (request, response) => {
    const token = String(request.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const result = backgroundAlerts.poll(token, request.query.after);
    response.set("Cache-Control", "no-store");
    if (!result) return response.status(401).json({ error: "Device not registered." });
    response.json(result);
  });

  router.get("/noyau-ca.cer", async (request, response, next) => {
    try {
      if (!process.env.NOYAU_CA_CERT || isStranger(request)) return response.status(404).end();
      response.type("application/x-x509-ca-cert");
      response.setHeader("Content-Disposition", "attachment; filename=noyau-local-ca.cer");
      response.send(await fs.readFile(process.env.NOYAU_CA_CERT));
    } catch (error) {
      next(error);
    }
  });

  // The authority of the easy address, for the person's other devices; 404 while it is off.
  router.get("/noyau-easy.cer", async (request, response, next) => {
    try {
      if (isStranger(request)) return response.status(404).end();
      const authority = await easyAuthority();
      if (!authority) return response.status(404).end();
      response.type("application/x-x509-ca-cert");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Content-Disposition", "attachment; filename=noyau-easy-address.cer");
      response.send(authority);
    } catch (error) {
      next(error);
    }
  });

  router.get("/version.json", async (request, response, next) => {
    try {
      response.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      const build = await clientVersion();
      // AGPL-3.0 section 13: remote users must be able to obtain the source code of the running version.
      response.json({
        // Installed apps update themselves from build, entry and minApp without a session.
        ...(isStranger(request) ? {} : { version: appVersion, release: `${appVersion}+${build}` }),
        build,
        minApp: MIN_NATIVE_APP,
        entry: build === "dev" ? null : clientVersionEntry(),
        license: "AGPL-3.0-only",
        sourceUrl: process.env.NOYAU_SOURCE_URL || DEFAULT_SOURCE_URL,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/manifest.webmanifest", (request, response) => {
    const profile = profileService.resolve(request.query.profile);
    const color = MANIFEST_COLORS[profile.theme] || MANIFEST_COLORS.noyau;
    const suffix = profile.id === primaryProfileId ? "" : ` · ${profile.name}`;
    response.setHeader("Cache-Control", "no-store");
    response.type("application/manifest+json").send(JSON.stringify({
      name: `Noyau${suffix} — Centre de commande`,
      short_name: `Noyau${suffix}`,
      description: "Centre de commande local pour agents, projets et automatisations.",
      id: `/?profile=${profile.id}`,
      start_url: `/?profile=${encodeURIComponent(profile.id)}`,
      scope: "/",
      display: "standalone",
      background_color: color,
      theme_color: color,
      orientation: "any",
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      ],
      share_target: SHARE_TARGET,
    }));
  });

  // Reached only when the service worker could not take the share (first launch, worker not installed yet).
  router.post("/share-target", (_request, response) => response.redirect(303, "/?share=unavailable"));

  router.get("/install/build/:grant/manifest.plist", async (request, response, next) => {
    try {
      const resolved = await grantedBuild(request);
      if (!resolved || resolved.artifact.platform !== "ios" || !resolved.module.deviceBuild?.ios) {
        return response.status(404).end();
      }
      const origin = httpsOrigin(request);
      const artifactUrl = `${origin}/install/build/${encodeURIComponent(request.params.grant)}/${encodeURIComponent(resolved.artifact.name)}`;
      response.setHeader("Cache-Control", "no-store");
      response.type("text/xml").send(iosInstallManifest({
        artifactUrl,
        bundleId: resolved.module.deviceBuild.ios.bundleId,
        bundleVersion: resolved.module.deviceBuild.ios.bundleVersion,
        title: resolved.module.deviceBuild.ios.title,
      }));
    } catch (error) {
      next(error);
    }
  });

  router.get("/install/build/:grant/:filename", async (request, response, next) => {
    try {
      const resolved = await grantedBuild(request);
      if (!resolved || request.params.filename !== resolved.artifact.name) {
        return response.status(404).end();
      }
      response.setHeader("Cache-Control", "no-store");
      response.type(resolved.artifact.platform === "ios" ? "application/octet-stream" : "application/vnd.android.package-archive");
      response.download(resolved.artifact.file, resolved.artifact.name, { dotfiles: "allow" });
    } catch (error) {
      next(error);
    }
  });

  router.get("/download/project-file/:grant/:filename", async (request, response, next) => {
    try {
      const verified = verifyProjectFileGrant(buildGrantSecret, request.params.grant);
      if (!verified || verified.filename !== request.params.filename || !(await fileAccess.grantStillReadable(verified))) {
        return response.status(404).end();
      }
      const filePath = await projectFilesService.getFilePath(verified.projectId, verified.filename);
      await sendStoredFile(request, response, filePath, verified.filename, { cacheControl: null, sandboxPdf: true });
    } catch (error) {
      next(error);
    }
  });

  // Notification icon: fetched by the browser outside the app session, so without auth.
  // Exposes only an image (project logo or agent icon), never session data.
  router.get("/notification-icon/:id", async (request, response, next) => {
    try {
      const id = String(request.params.id).replace(/\.png$/, "");
      const session = validSessionId(id) ? store.get(id) : null;
      const file = session?.projectLogo
        ? (session.projectId ? await projectImages.logoFile(session.projectId) : null)
          || await projectLogos.find(session.cwd).catch(() => null)
        : null;
      response.setHeader("Cache-Control", NOTIFICATION_ICON_CACHE_CONTROL);
      // Public URL read by the OS notification service: raster thumbnails only, never SVG.
      const roots = session?.projectId ? projectImages.logoRoots(session.projectId, file) : [session?.cwd];
      if (file && await projectImages.sendLogo(response, file, roots, { svg: false })) return;
      const fallback = assistantIcon(session?.assistant);
      if (!fallback) return response.status(404).end();
      response.sendFile(fallback, { root: path.join(root, process.env.NODE_ENV === "production" ? "dist" : "apps/web/public") });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
