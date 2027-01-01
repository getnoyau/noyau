// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page, { lang: "en" }); });

const posts = (page) => page.evaluate(() => window.apiCalls.filter((call) => call.method === "POST"));

test("the card gives the consent in full; a setting that moved asks again, and only the new card is applied", async ({ page }) => {
  await page.goto("/e2e/change-request.html?moved");
  const card = page.getByTestId("change-request-card");
  await expect(card).toContainText("I understand this account could be restricted or banned, and I allow Noyau to publish comments automatically in my browser.");
  await expect(card).toContainText("Up to 3 comments a day will be published on other accounts’ YouTube posts without asking you.");
  await card.getByRole("button", { name: "Allow and publish" }).click();
  await expect(card).toContainText("This setting changed since the request");
  await expect(card).toContainText("5");
  await card.getByRole("button", { name: "Allow and publish" }).click();
  await expect(card).toHaveCount(0);
  expect(await posts(page)).toEqual(["first", "second"].map((digest) => ({ url: "/api/change-requests/chg-1/allow", method: "POST", body: { digest, language: "en" } })));
});

test("the owner refuses", async ({ page }) => {
  await page.goto("/e2e/change-request.html");
  const card = page.getByTestId("change-request-card");
  await card.getByRole("button", { name: "Refuse" }).click();
  await expect(card).toHaveCount(0);
  expect((await posts(page)).map((call) => call.url)).toEqual(["/api/change-requests/chg-1/refuse"]);
});

test("a playbook that needs the person's browser is prepared, and opens for them to start", async ({ page }) => {
  await page.goto("/e2e/change-request.html?opens");
  const card = page.getByTestId("change-request-card");
  await expect(card).toContainText("Nothing starts with this tap");
  await card.getByRole("button", { name: "Save and open the playbook" }).click();
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => window.opened)).toEqual(["/?view=playbooks&project=atlas&run=pbr-1"]);
});

test("accounts of Social: who reads and publishes, whose they are, and what a removal deletes for good", async ({ page }) => {
  await page.goto("/e2e/change-request.html?social&full");
  const card = page.getByTestId("change-request-card");
  for (const text of ["@acme (Instagram) is followed in this project. Nothing is published by this.", "can go out through Zernio.", "can go out through a connected service.", "TwitterAPIs is a paid service", "perhaps by an agent", "Noyau cannot tell whether this account is yours",
    "Its saved figures since October 3, 2026 are deleted for good, with its links to your services. That includes 12 days typed by hand.", "At least 3 planned posts for this account are not cancelled", "It has no saved figures."]) await expect(card).toContainText(text);
  await expect(card.getByRole("button", { name: "Apply" })).toBeVisible();
  await page.goto("/e2e/change-request.html?social=remove");
  await card.getByRole("button", { name: "Remove and delete its figures" }).click();
  await expect(card).toHaveCount(0);
  expect((await posts(page)).map((call) => call.url)).toEqual(["/api/change-requests/chg-1/allow"]);
});
