// SPDX-License-Identifier: AGPL-3.0-only
// Chronométrage d'un relevé de conversation : chaque étape mesurée, les lectures secondaires bornées dans le temps.
export function phaseTimer(now = () => performance.now()) {
  const started = now();
  const phases = [];
  const record = (name, from) => phases.push({ name, ms: now() - from });
  return {
    async step(name, work) {
      const from = now();
      try { return await work; } finally { record(name, from); }
    },
    // Une lecture accessoire (capture du terminal, sous-agents) ne doit jamais retenir les messages : passé le délai, valeur de repli.
    async bounded(name, work, ms, fallback) {
      const from = now();
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ late: true }), ms); });
      try {
        const result = await Promise.race([Promise.resolve(work).then((value) => ({ value }), () => ({ value: fallback })), late]);
        if (result.late) { phases.push({ name, ms: now() - from, late: true }); return fallback; }
        record(name, from);
        return result.value;
      } finally { clearTimeout(timer); }
    },
    total: () => now() - started,
    phases: () => phases.slice(),
    header() {
      const items = phases.map(({ name, ms, late }) => `${name};dur=${ms.toFixed(1)}${late ? ';desc="délai dépassé"' : ""}`);
      return [...items, `total;dur=${(now() - started).toFixed(1)}`].join(", ");
    },
  };
}

export function slowSummary(phases, total) {
  return `${Math.round(total)} ms (${phases.map(({ name, ms, late }) => `${name} ${Math.round(ms)}${late ? "+" : ""}`).join(", ")})`;
}
