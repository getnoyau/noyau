// SPDX-License-Identifier: AGPL-3.0-only
// Plugin exemple : chaque compte a son propre compteur (ctx.storage est rangé par compte).
import { blocks, definePlugin, storedCollection } from "@noyau/plugin-sdk";

const count = async (ctx) => (await ctx.storage.get("count")) || 0;

async function greet({ name }, ctx) {
  const total = (await count(ctx)) + 1;
  await ctx.storage.set("count", total);
  return { message: `${ctx.settings.greeting || "Bonjour"} ${String(name || "").slice(0, 60)} !`, total };
}

const summary = async (ctx) => [
  blocks.stat("Salutations", String(await count(ctx)), "pour votre compte"),
  blocks.button("Remettre à zéro", "reset"),
];

export default definePlugin({
  tools: { greet },
  routes: {
    "GET /count": async (_request, ctx) => ({ count: await count(ctx) }),
  },
  actions: {
    greet: (payload, ctx) => greet(payload, ctx),
    reset: async (_payload, ctx) => { await ctx.storage.set("count", 0); return { count: 0 }; },
  },
  views: {
    home: async (_payload, ctx) => blocks.view("Bonjour",
      blocks.text("Un plugin isolé : il ne voit que ses propres données, compte par compte."),
      await summary(ctx),
      blocks.divider(),
      blocks.form("greet", [{ key: "name", label: "Qui saluer ?", type: "text", placeholder: "Sam" }], "Saluer"),
    ),
  },
  // Carnet de vœux hors ligne : lu et modifié sans réseau dans la vue en iframe, synchronisé au retour.
  offline: {
    wishes: storedCollection("wishes", { validate: ({ text }) => { if (!String(text || "").trim()) throw new Error("Vœu vide."); return { text: String(text).slice(0, 280) }; } }),
  },
  widgets: {
    counter: async (_payload, ctx) => blocks.view("Salutations", await summary(ctx)),
  },
});
