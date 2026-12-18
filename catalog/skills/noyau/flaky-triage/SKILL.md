---
name: flaky-triage
description: Decide whether a failing end-to-end test is flaky or a real bug - rerun it alone many times, then fix it or quarantine it with an owner and an issue. Use when a test fails outside the area your change touched.
---

# Flaky test triage

A flaky test is a bug in the test or the app, never "just noise".

## 1. Reproduce alone
- Same machine and browser as the failure. With Playwright:
  `npx playwright test <file>.spec.ts:<line> --repeat-each=50 --workers=4`
- If it only fails in full runs, repeat under load (`--workers=16`) or together with the spec it may interfere with (shared build output, ports, files).
- Fails alone: real bug, not flaky. Fix it or hand it to the owner of that area.

## 2. Passes alone, failed in the suite
- Read the failure artefacts (trace, screenshot, error context) and the test: fixed waits (`waitForTimeout`, clock steps), reads right after an action without auto-waiting assertions, state shared between specs.
- Fix when the cause is clear and test-only (replace fixed waits with web-first assertions such as `expect(locator).toHaveText`). Run it 50 times again.
- Not fixable now: quarantine it.

## 3. Quarantine
- Open an issue first, with the failure and what you tried.
- Move the test to a separate quarantine project or tag (for example `@quarantine` with `--grep-invert` in the main run and its own run with retries). Record the test id, date, owner, cause seen and issue link next to it.
- Quarantined tests still run and are still reported; only the main run ignores their result.

## 4. Leave quarantine
When fixed: remove the quarantine mark, note the fixing commit in the issue and close it.
