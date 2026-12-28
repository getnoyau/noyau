// SPDX-License-Identifier: AGPL-3.0-only
// Spanish copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "El espacio autoalojado para tus agentes de IA.", accent: "espacio autoalojado", lead: "Claude Code, Codex y 25+ motores, en tu máquina." },
    demo: "Probar la demo",
    platforms: { web: "App web móvil" },
    points: { engines: "Tus suscripciones, cualquier motor.", review: "Un segundo modelo revisa el trabajo.", browser: "Agentes que usan la web." },
    trust: ["Open source", "Autoalojado", "Cero telemetría"],
    now: {
      computer: {
        title: "Tus agentes usan tu ordenador, como lo harías tú.",
        points: ["Cualquier app, cualquier ajuste del sistema.", "Supervisado: apruebas un plan. O autónomo.", "Toca el ratón y la pantalla vuelve a ser tuya.", "Captchas e inicios de sesión te llegan a ti, incluso en el teléfono."],
        note: "Desactivado por defecto. Linux y macOS; todavía no con la instalación habitual de Windows.",
        cta: "Control del ordenador",
      },
      voice: { title: "Habla con Noyau.", text: "Abre páginas, responde con tus datos y propone un agente para el resto." },
      playbooks: { title: "Un trabajo que se comprueba solo.", text: "Los playbooks verifican cada paso y se reanudan tras un fallo. Las misiones nunca se atascan." },
      plugins: { title: "Plugins, como Social.", text: "Cuentas, calendario de publicación, auditoría y tendencias, en un solo plugin." },
      soon: "Vídeo próximamente",
    },
  },
  scenes: {
    label: "Noyau, escena a escena", play: "Reproducir", pause: "Pausa", seek: "Posición en la escena", speed: "Velocidad doble",
    tabs: { merge: "Una pantalla", tasks: "Tareas", flows: "Flujos", away: "Por la noche", quota: "Cuotas", handoff: "Relevos", notes: "Notas", plugins: "Plugins", team: "Equipo", phone: "Móvil" },
    caps: {
      merge: "Una sola pantalla para todos.",
      tasks: "Tus tickets, hechos por tus agentes.",
      flows: "Fija el objetivo, los pasos siguen.",
      away: "Siguen trabajando cuando no estás.",
      quota: "¿Sin cuota? Siguiente cuenta.",
      handoff: "Los agentes se pasan el trabajo.",
      notes: "Tus notas de Obsidian, en ambos sentidos.",
      plugins: "Añade solo lo que necesitas.",
      team: "Todo el equipo, un solo Noyau.",
      phone: "Desde tu móvil.",
    },
    says: {
      merge: ["Cinco terminales abiertas.", "Noyau las *reúne*.", "Todo en *una sola pantalla*."],
      tasks: ["Escribe la tarea.", "Ponla *en marcha*.", "Rama, PR y pruebas *en la tarjeta*.", "Un segundo modelo *ve el error*."],
      flows: ["Elige *un objetivo*.", "Aplícalo *a tu proyecto*.", "Los pasos *van en orden*.", "Tú tienes *la última palabra*."],
      away: ["Describe *el trabajo*.", "Noyau *lo reparte*.", "Avanza *durante la noche*.", "Por la mañana, *el informe*."],
      quota: ["¿Cuota *agotada*?", "Noyau pasa *a la siguiente cuenta*.", "La memoria *va con él*.", "Tus cuotas, *en directo*."],
      handoff: ["Forma *un equipo*.", "Los agentes *se escriben*.", "Ves *cada mensaje*."],
      notes: ["Escribe en *Obsidian*.", "La nota llega *a Noyau*.", "Conecta *tu bóveda* una vez.", "Se sincroniza *en ambos sentidos*."],
      plugins: ["¿Necesitas *algo más*?", "Añade *un plugin*.", "Activo *al instante*."],
      team: ["Alguien *se registra*.", "Elige *sus permisos*.", "Aprueba.", "Todo el equipo, *un solo Noyau*."],
      phone: ["Un agente *espera tu respuesta*.", "Un toque *basta*.", "El trabajo *sigue*.", "Tu escritorio *también*."],
    },
  },
};
