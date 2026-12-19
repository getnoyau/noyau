// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { heavyTestRefusal, heavyTestRun } from "./heavy-test-guard.js";

const HEAVY = [
  "npm test", "npm t", "npm run test", "npm run -s test", "npm --prefix apps/web test", "npm run test:e2e", "npm run test:e2e -- e2e/a.spec.mjs", "npm run test:coverage", "pnpm test", "yarn test", "bun test",
  "npx playwright test", "npx playwright test e2e/a.spec.mjs", "npx --yes playwright@1.50.0 test", "PW_PORT=5310 npx playwright test e2e/a.spec.mjs", "node_modules/.bin/playwright test", "pnpm exec playwright test", "yarn playwright test",
  "node node_modules/playwright/cli.js test", "timeout 600 npx playwright test", "cd x && npm test 2>&1 | tail -5", "bash -c 'npm test'", "nice -n 10 npm test", "ionice -c 3 npm test",
  "systemd-run --user --scope -p MemoryMax=2G -- npm test",
  "node --test", "node --test $F", 'node --test "$FILES"', "node --test apps/server/*.test.js", "node --test test/", "node --test --test-name-pattern x", "node scripts/run-tests.mjs", "node scripts/run-tests.mjs apps/server/*.test.js",
  "npx vitest run", "vitest", "npx jest",
];
const LIGHT = [
  "node --test apps/server/a.test.js", "node --test $dir/a.test.js", "node --test --test-name-pattern x apps/server/a.test.js", "node scripts/run-tests.mjs apps/server/a.test.js", "npm test -- apps/server/a.test.js", "npx vitest run src/a.test.ts",
  "ssh ci@test-box 'cd ci && npm test'", "ssh desktop npx playwright test", "npx playwright --version", "npx playwright install chromium", "npx vitest --version", "npm run build", "npm install", "npm run lint", "node server.js --test-mode",
  "git commit -m 'run npm test'", "rg 'npx playwright test' docs", "echo npm test", "cat > a.md <<EOT\nnpm test\nEOT", "", "npm", "npx",
];

for (const command of HEAVY) test(`heavy: ${command}`, () => assert.ok(heavyTestRun(command)));
for (const command of LIGHT) test(`light: ${command}`, () => assert.equal(heavyTestRun(command), null));

test("nothing is refused until a test machine is set", () => {
  assert.equal(heavyTestRefusal("npm test", ""), null);
  assert.match(heavyTestRefusal("npx playwright test", "test-box"), /browser tests.*test-box/);
});
