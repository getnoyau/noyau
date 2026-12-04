// SPDX-License-Identifier: AGPL-3.0-only
// Opens « Fichiers du projet » from a thread: header button on desktop, « ⋯ » menu tile on the phone.
export async function openProjectFiles(page, { timeout = 30_000 } = {}) {
  const more = page.locator('[data-tour="thread-more"]:visible').first();
  await page.locator('[data-tour="files"]:visible, [data-tour="thread-more"]:visible').first().waitFor({ timeout });
  if (!(await page.locator('[data-tour="files"]:visible').count())) await more.click();
  const button = page.locator('[data-tour="files"]:visible, .ny-tmenu button[aria-label="Fichiers du projet"]:visible, .ny-tmenu button[aria-label="Project files"]:visible').first();
  await button.click({ timeout });
}
