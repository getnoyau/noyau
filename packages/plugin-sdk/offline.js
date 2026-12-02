// SPDX-License-Identifier: AGPL-3.0-only
// Collection hors ligne prête à l'emploi, rangée dans ctx.storage (donc par compte) : chaque
// enregistrement porte un numéro de révision ; une écriture faite sur une révision dépassée
// devient un conflit que l'appareil garde et montre, sauf choix explicite « garder ma version ».
export function storedCollection(key, { validate = (data) => data } = {}) {
  const read = async (ctx) => (await ctx.storage.get(key)) || {};
  return {
    async pull(_query, ctx) { return Object.values(await read(ctx)); },
    async push(op, ctx) {
      const records = await read(ctx);
      const current = records[op.recordId];
      if (current && !op.force && op.baseRev !== current.rev) return { status: "conflict", record: current };
      if (op.type === "delete") { delete records[op.recordId]; await ctx.storage.set(key, records); return { status: "ok" }; }
      let data;
      try { data = validate(op.data || {}, current || null); } catch (error) { return { status: "invalid", error: error.message }; }
      const record = { ...(current || {}), ...data, id: op.recordId, rev: (current?.rev || 0) + 1, updatedAt: Date.now() };
      records[op.recordId] = record;
      await ctx.storage.set(key, records);
      return { status: "ok", record };
    },
  };
}
