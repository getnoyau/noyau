// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "@playwright/test";
// PW_PORT : un port par worktree, pour ne pas réutiliser le serveur vite d'un autre agent.
const port = Number(process.env.PW_PORT) || 4178;
export default defineConfig({ testDir: "./e2e", testMatch: "**/*.spec.mjs", use: { baseURL: `http://127.0.0.1:${port}`, locale: "fr-FR" }, outputDir: ".data/e2e-results", reporter: "line", webServer: { command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`, url: `http://127.0.0.1:${port}/e2e/admin-center.html`, reuseExistingServer: !process.env.PW_PORT } });
