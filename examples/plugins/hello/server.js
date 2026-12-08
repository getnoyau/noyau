// SPDX-License-Identifier: AGPL-3.0-only
// Example plugin: each account has its own counter (ctx.storage is scoped per account).
import { blocks, definePlugin, storedCollection } from "@getnoyau/plugin-sdk";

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
  // Offline wish list: read and edited without network in the iframe view, synced on return.
  offline: {
    wishes: storedCollection("wishes", { validate: ({ text }) => { if (!String(text || "").trim()) throw new Error("Vœu vide."); return { text: String(text).slice(0, 280) }; } }),
  },
  widgets: {
    counter: async (_payload, ctx) => blocks.view("Salutations", await summary(ctx)),
  },
});
