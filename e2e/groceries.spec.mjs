// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import { RECIPES } from "../shared/recipes.js";
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr")); });
test("recipe catalog is visual, searchable and navigable", async ({ page }) => {
  const errors = []; page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1050 }); await page.goto("/e2e/groceries.html?profile=visual-catalog");
  await expect(page.getByRole("heading", { name: /Moins de courses/ })).toBeVisible(); await expect(page.locator(".gr-recipe")).toHaveCount(48);
  await page.getByRole("button", { name: "Encore des idées" }).click(); await expect(page.locator(".gr-recipe")).toHaveCount(96);
  await page.getByRole("combobox", { name: "Famille de recettes" }).selectOption("tagine"); await expect(page.locator(".gr-recipe")).toHaveCount(RECIPES.filter((recipe) => recipe.familyId === "tagine").length);
  await page.getByRole("combobox", { name: "Famille de recettes" }).selectOption("all");
  await page.getByRole("textbox", { name: "Chercher une recette" }).fill("Risotto forestier"); await expect(page.locator(".gr-recipe")).toHaveCount(1);
  await page.getByRole("button", { name: "Voir Risotto forestier" }).click(); await expect(page.getByRole("dialog")).toBeVisible(); await page.getByRole("button", { name: "Suivante →" }).click(); await expect(page.getByRole("dialog")).toBeVisible(); await page.getByRole("button", { name: "Fermer", exact: true }).click();
  await page.getByRole("textbox", { name: "Chercher une recette" }).fill(""); await page.locator(".gr-photo-surface").first().evaluate(async (element) => { const image = new Image(); image.src = getComputedStyle(element).backgroundImage.slice(5, -2); await image.decode(); });
  await page.evaluate(() => window.scrollTo(0, 0)); await fs.mkdir(".data/e2e-artifacts", { recursive: true }); await page.screenshot({ path: ".data/e2e-artifacts/courses-desktop.png", fullPage: false }); expect(errors).toEqual([]);
});
test("mobile menu accepts recipes, pantry updates costs and offline choices survive reload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr")); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/groceries.html?profile=visual-mobile&offline=1");
  await expect(page.locator(".gr-recipe")).toHaveCount(48); await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.getByRole("button", { name: /Commençons par/ }).click(); await page.getByLabel(/Je confirme le nombre/).check(); await page.getByRole("button", { name: "Enregistrer mes préférences" }).click();
  await page.locator(".gr-recipe").first().getByRole("button", { name: /^Voir / }).click(); await page.getByRole("dialog").getByRole("button", { name: "Ajouter au panier" }).click();
  await page.getByRole("button", { name: /Mon menu/ }).click(); await expect(page.locator(".gr-menu-card")).toHaveCount(1);
  await page.getByRole("button", { name: /Mon panier/ }).click(); const line = page.locator(".gr-ingredient").first(); await expect(line).toBeVisible(); await line.getByRole("checkbox").check(); await expect(line).toHaveClass(/owned/); await page.reload();
  await page.getByRole("button", { name: /Mon panier/ }).click(); await expect(page.locator(".gr-ingredient.owned")).toHaveCount(1); await page.getByRole("button", { name: /À cuisiner/ }).click();
  await fs.mkdir(".data/e2e-artifacts", { recursive: true }); await page.screenshot({ path: ".data/e2e-artifacts/courses-mobile.png", fullPage: false });
});


test("imported recipe saves directly and errors appear inside the form", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr")); await page.goto("/e2e/groceries.html?profile=personal-recipe-save-v2");
  await page.getByRole("button", { name: "＋ Ajouter ma recette" }).click();
  const importDialog = page.getByRole("dialog", { name: "Importer une recette" });
  await importDialog.getByLabel("Lien de la recette").fill("https://www.750g.com/plat.htm");
  await importDialog.getByRole("button", { name: "Importer la recette" }).click();
  await page.getByRole("complementary", { name: "Imports de recettes" }).getByRole("button", { name: "Vérifier" }).click();
  const dialog = page.getByRole("dialog", { name: "Ma recette" });
  await expect(dialog.getByLabel("Ingrédient 1", { exact: true })).toHaveValue("rice");
  await expect(dialog.getByLabel("Type de recette")).toBeVisible();
  await expect(dialog.locator('input[type="checkbox"]')).toHaveCount(0);
  await dialog.getByLabel("Ingrédient 2", { exact: true }).selectOption("rice");
  await dialog.getByRole("button", { name: "Enregistrer ma recette" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Ingrédients ou quantités invalides.");
  await dialog.getByLabel("Ingrédient 2", { exact: true }).selectOption("tomato");
  await dialog.getByRole("button", { name: "Enregistrer ma recette" }).click(); await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Mes favoris", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Voir Plat importé" })).toBeVisible();
  await page.getByRole("button", { name: "À cuisiner", exact: true }).click();
  await page.getByRole("combobox", { name: "Famille de recettes" }).selectOption("personal");
  await expect(page.getByRole("button", { name: "Voir Plat importé" })).toBeVisible();
  await page.reload(); await page.getByRole("combobox", { name: "Famille de recettes" }).selectOption("personal");
  await expect(page.getByRole("button", { name: "Voir Plat importé" })).toBeVisible();
});

test("automatic catalog candidates never enter a basket before confirmation", async ({ page }) => {
  await page.goto("/e2e/groceries.html?profile=catalogue-candidates"); await page.getByRole("button", { name: /Bons plans/ }).click();
  // Les relevés lus automatiquement ne sont ni listés comme offres ni ajoutés au panier ; un relevé manuel part d'un formulaire vide.
  await expect(page.getByRole("heading", { name: "D’où viennent les prix" })).toBeVisible(); await expect(page.getByText("Riz 1 kg")).toHaveCount(0);
  await page.getByText("Ajouter mes propres relevés").click(); await page.getByRole("button", { name: "Ajouter un relevé" }).click();
  const dialog = page.getByRole("dialog", { name: /Un vrai prix/ }); await expect(dialog.getByLabel("Prix du paquet (€)")).toHaveValue("");
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click(); await page.getByRole("button", { name: /Mon panier/ }).click(); await expect(page.locator(".gr-ingredient")).toHaveCount(0);
});


test("personal excluded recipe remains searchable and can be added for one meal", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  await page.goto("/e2e/groceries.html?profile=personal-exclusion");
  await page.getByRole("textbox", {name:"Chercher une recette"}).fill("arr");
  const card=page.locator(".gr-recipe").filter({hasText:"Soup Arrietty"});
  await expect(card).toBeVisible(); await expect(card).toContainText("contraintes alimentaires");
  await page.getByRole("button", {name:"Mes favoris",exact:true}).first().click();
  const liked=page.locator(".gr-recipe").filter({hasText:"Soup Arrietty"});
  await expect(liked.getByRole("button",{name:"Ignorer cette recette"})).toHaveCount(0);
  page.once("dialog", async dialog => { expect(dialog.message()).toContain("Brocoli"); await dialog.accept(); });
  await expect(liked.getByRole("button",{name:"Ajouter au panier"}).locator("svg")).toHaveCount(1);
  await liked.getByRole("button",{name:"Ajouter au panier"}).click();
  await expect(liked.getByRole("button",{name:"Retirer du panier"})).toBeVisible();
  await page.getByRole("button",{name:/Mon menu/}).click();
  const meal = page.locator(".gr-menu-card").filter({hasText:"Soup Arrietty"}); await expect(meal).toBeVisible();
  await page.setViewportSize({width:390,height:844}); const firstBox=await meal.getByRole("button",{name:/Remplacer/}).boundingBox(); const closeBox=await meal.getByRole("button",{name:/^Retirer/}).boundingBox(); expect(Math.abs(firstBox.y-closeBox.y)).toBeLessThan(8);
  await meal.getByRole("button",{name:/^Retirer/}).click(); await expect(meal).toHaveCount(0); await page.reload(); await page.getByRole("button",{name:/Mon menu/}).click(); await expect(page.locator(".gr-menu-card").filter({hasText:"Soup Arrietty"})).toHaveCount(0);
  await page.getByRole("button",{name:"Mes favoris",exact:true}).first().click(); page.once("dialog", async dialog => dialog.accept()); await page.locator(".gr-recipe").filter({hasText:"Soup Arrietty"}).getByRole("button",{name:"Ajouter au panier"}).click();
  await page.setViewportSize({width:390,height:844}); await page.getByRole("button",{name:/Mon panier/}).click();
  const line=page.locator(".gr-ingredient").first(); const labelBox=await line.locator("label").first().boundingBox(); const removeBox=await line.getByRole("button",{name:/Retirer .* du panier/}).boundingBox();
  expect(Math.abs((labelBox.y+labelBox.height/2)-(removeBox.y+removeBox.height/2))).toBeLessThan(5);
});


test("queue several recipe URLs and review them when ready", async ({ page }) => {
 await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr")); await page.goto("/e2e/groceries.html?profile=import-queue");
 for (const url of ["https://example.com/one", "https://example.com/two"]) {
   await page.getByRole("button", {name:"＋ Ajouter ma recette"}).click();
   const modal=page.getByRole("dialog", {name:"Importer une recette"}); await modal.getByLabel("Lien de la recette").fill(url);
   await modal.getByRole("button", {name:"Importer la recette"}).click(); await expect(modal).toHaveCount(0);
 }
 const queue=page.getByRole("complementary", {name:"Imports de recettes"});
 await expect(queue.locator(".gr-import-job")).toHaveCount(2);
 await page.getByRole("button",{name:/Mon menu/}).click();
 await expect(queue.getByRole("button",{name:"Vérifier"})).toHaveCount(2);
 await queue.getByRole("button",{name:"Vérifier"}).first().click();
 const modal=page.getByRole("dialog",{name:"Ma recette"}); await expect(modal.getByLabel("Nom de la recette")).toHaveValue("Plat importé");
 await modal.getByRole("button",{name:"Fermer",exact:true}).click();
 await expect(queue.getByRole("button",{name:"Vérifier"})).toHaveCount(2);
 await queue.getByRole("button",{name:"Vérifier"}).first().click();
 await modal.getByRole("button",{name:"Enregistrer ma recette"}).click();
 await expect(queue.locator(".gr-import-job")).toHaveCount(1);
});

test('basket shows recipe usage and saves meals and ingredients to history',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/e2e/groceries.html?profile=personal-exclusion');
 await page.getByRole('button',{name:'Mes favoris',exact:true}).first().click();page.once('dialog',d=>d.accept());await page.locator('.gr-recipe').filter({hasText:'Soup Arrietty'}).getByRole('button',{name:'Ajouter au panier'}).click();
 await page.getByRole('button',{name:/Mon panier/}).click();const counter=page.locator('.gr-ingredient-recipes').first();await expect(counter).toContainText('1 recette');await counter.click();const modal=page.getByRole('dialog');await expect(modal.getByRole('button',{name:'Soup Arrietty'})).toBeVisible();await modal.getByRole('button',{name:'Fermer',exact:true}).click();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'J’ai fait mes courses'}).click();await expect(page.getByRole('heading',{name:'Paniers validés'})).toBeVisible();await expect(page.locator('.gr-shopping-history-item').first()).toHaveAttribute('open','');await expect(page.locator('.gr-shopping-history-item')).toContainText('Soup Arrietty');await page.reload();await page.getByRole('button',{name:'Mes semaines'}).click();await expect(page.locator('.gr-shopping-history-item')).toHaveCount(1);
});
