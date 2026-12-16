// SPDX-License-Identifier: AGPL-3.0-only
// Spanish copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "El espacio autoalojado para tus agentes de IA.", accent: "espacio autoalojado", lead: "Claude Code, Codex y 25+ motores, en tu máquina." },
    demo: "Probar la demo",
    platforms: { web: "App web móvil" },
    points: { engines: "Tus suscripciones, cualquier motor.", review: "Un segundo modelo revisa el trabajo.", browser: "Agentes que usan la web." },
    trust: ["Open source", "Autoalojado", "Cero telemetría"],
  },
  scenes: {
    label: "Noyau, escena a escena", play: "Reproducir", pause: "Pausa",
    caps: {
      merge: "Una sola pantalla para todos.",
      away: "Siguen trabajando cuando no estás.",
      quota: "¿Sin cuota? Siguiente cuenta.",
      handoff: "Los agentes se pasan el trabajo.",
      phone: "Desde tu móvil.",
    },
    mergeLead: "Cada agente, su motor, su cuota y lo que espera, en un solo lugar. Responde desde tu escritorio o tu móvil.",
    states: { working: "Trabajando", waiting: "Te espera", done: "Listo" },
    chat: { ask: "Añade Apple Pay al pago.", did: "Hecho. Pasan 48 tests.", ship: "Publícalo.", shipped: "Pull request abierta, CI en verde." },
    plan: ["Exportar las facturas", "Escribir los tests", "Revisar el código", "Abrir la pull request"],
    quota: { before: "Pasan 14 tests. Sigo.", note: "Personal se quedó sin cuota. Cambio a Equipo.", after: "Mismo hilo, misma memoria. Continúo.", accounts: ["Personal", "Equipo"] },
    handoff: { ask: "La página de docs ya está en línea. ¿La pruebas?", reply: "Los dos ejemplos funcionan." },
    phone: { ask: "¿Lanzo la prueba de pago?", allow: "Permitir", deny: "Rechazar", reply: "En marcha." },
  },
};
