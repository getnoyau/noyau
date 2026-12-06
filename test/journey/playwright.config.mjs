// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "@playwright/test";
// Journey against a real Noyau installed on a blank machine (test/journey/run.sh); no local web server.
export default defineConfig({ testDir: ".", testMatch: "*.spec.mjs", workers: 1, timeout: 300_000, reporter: "line", outputDir: "../../.data/journey/results",
  use: { baseURL: process.env.JOURNEY_URL, ignoreHTTPSErrors: true, locale: "fr-FR", screenshot: "only-on-failure", trace: "retain-on-failure" } });
