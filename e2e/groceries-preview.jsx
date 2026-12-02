// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import GroceriesView from "../src/groceries.jsx";
import { applyGroceryOperation, initialGroceries } from "../shared/groceries.js";
const profileId = new URLSearchParams(location.search).get("profile") || "visual-test";
const serverKey = `fixture-grocery-server:${profileId}`;
let server = JSON.parse(sessionStorage.getItem(serverKey) || "null") || initialGroceries();
if (profileId === "personal-exclusion" && !(server.customRecipes || []).length) {
  server.settings.householdConfirmed = true; server.settings.excludedIngredients = ["broccoli"];
  server = applyGroceryOperation(server, {type:"custom-recipe",payload:{id:"custom-arrietty-e2e",title:"Soup Arrietty",subtitle:"Soupe",minutes:30,servings:2,ingredients:[{ingredientId:"broccoli",quantity:200},{ingredientId:"milk",quantity:200}],steps:["Cuire les légumes"],vegetarian:true}});
}

let importJobs = [];
const importResult = { title: "Plat importé", subtitle: "Recette de test", minutes: 25, servings: 2, rawIngredients: ["200 g de riz", "300 g de tomates"], ingredients: [{ ingredientId: "rice", quantity: 200 }, { ingredientId: "tomato", quantity: 300 }], steps: ["Cuire le riz", "Ajouter les tomates"], sourceUrl: "https://www.750g.com/plat.htm" };
const request = async (path, options) => {
  if (new URLSearchParams(location.search).has("offline")) throw new Error("Offline fixture");
  if (path === "/api/groceries/import-jobs" && options?.method === "POST") { const job = { id: crypto.randomUUID(), url: JSON.parse(options.body).url, status: "loading" }; importJobs.push(job); setTimeout(() => { job.status="ready"; job.result=importResult; }, profileId === "import-queue" ? 350 : 20); return { job: { ...job } }; }
  if (path === "/api/groceries/import-jobs") return { jobs: importJobs.map(({result, ...job}) => ({...job, title:result?.title})) };
  if (path.startsWith("/api/groceries/import-jobs/")) { const id=decodeURIComponent(path.split("/").pop()); if(options?.method === "DELETE") { importJobs=importJobs.filter(item=>item.id!==id); return {}; } return { job: importJobs.find(item=>item.id===id) }; }
  if (path === "/api/groceries/catalogues") return { running: false, completedAt: "2026-10-28T12:00:00Z", sources: [{ storeId: "carrefour", kind: "catalogue", url: "https://www.carrefour.fr/catalogue", status: "Page inaccessible" }], products: [{ storeId: "leclerc", label: "Riz 1 kg", priceCents: 230, currencyConfirmed: true, observedAt: "2026-10-28T12:00:00Z", sourceUrl: "https://www.e.leclerc/riz" }] };
  if (path === "/api/groceries/sync") { const batch = JSON.parse(options.body); if (batch.baseRevision !== server.revision) return { conflict: true, state: structuredClone(server) }; for (const operation of batch.operations) { server = applyGroceryOperation(server, operation); server.revision++; } sessionStorage.setItem(serverKey, JSON.stringify(server)); return { state: structuredClone(server), accepted: batch.operations.map((operation) => operation.id) }; }
  return { state: structuredClone(server) };
};
createRoot(document.getElementById("root")).render(<GroceriesView profileId={profileId} request={request} />);
