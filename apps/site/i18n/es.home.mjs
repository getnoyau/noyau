// SPDX-License-Identifier: AGPL-3.0-only
// Spanish copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Autoalojado · Multiusuario", title: "El espacio autoalojado para tus agentes de IA.", accent: "espacio autoalojado", lead: "Ejecuta Claude Code, Codex y 25+ motores de IA en tu máquina — solo o en equipo, del escritorio al móvil." },
    jobs: {
      kicker: "Hecho para el trabajo real", title: "Del primer prompt", accent: "a la rama fusionada.",
      lead: "Los desarrolladores ven ramas, pull requests y CI. Los demás ven el mismo avance en palabras sencillas: lo decide el perfil que eliges al instalar.",
      items: {
        board: ["Tablero", "Cada tarjeta conoce su rama.", "Rama, pull request, CI y revisión aparecen en la tarjeta mientras el agente trabaja, y la tarjeta avanza sola."],
        plans: ["Planes", "Déjaselo por la noche.", "Describe el trabajo, revisa las partes y Noyau las ejecuta dentro de la franja horaria que fijes."],
        review: ["Revisión", "Un segundo modelo revisa el trabajo.", "Otro motor revisa cada cambio antes de que te llegue y ordena lo que hay que corregir por gravedad."],
        browser: ["Navegador de misión", "Agentes que usan la web.", "El agente maneja un navegador real mientras miras. Fija una nota en la página o toma el control con un clic."],
        multichat: ["Multichat", "Cuatro hilos, una pantalla.", "Sigue agentes de varios proyectos lado a lado, con notas, el tablero o tu calendario en el panel de al lado."],
        team: ["Equipo", "Un servidor para todo el equipo.", "Cuentas, SSO y sandboxes en tu propio hardware. Cada persona tiene sus agentes y tú guardas las llaves."],
      },
    },
    trust: {
      kicker: "Tuyo de verdad", title: "Nada que creer a ciegas.", accent: "Compruébalo tú mismo.",
      items: [
        ["Autoalojado", "Noyau funciona en tu máquina o en tu servidor. Tu código, tus prompts y tu memoria nunca pasan por los nuestros."],
        ["Código abierto", "AGPL-3.0. Lee cada línea, haz un fork o audítalo antes de instalarlo."],
        ["Firmado", "Apps de escritorio firmadas y notarizadas, etiquetas de versión firmadas y un instalador que rechaza todo lo que no esté firmado."],
        ["Gratis", "Todas las funciones son gratis en tu propio hardware. Noyau Connect, el acceso remoto sin VPN, es la única opción de pago."],
      ],
    },
    compareCta: "Ver la comparación completa",
  },
  scenes: {
    section: { kicker: "El producto", title: "Míralo en acción.", accent: "Escena a escena." },
    label: "Noyau, escena a escena", play: "Reproducir", pause: "Pausa",
    tabs: [["cockpit", "Agentes"], ["models", "Cualquier motor"], ["board", "Tablero con Git"], ["plans", "Planes nocturnos"], ["multi", "Multichat"], ["browser", "Navegador de misión"]],
    caps: {
      models: ["Cambia de motor a mitad del hilo.", "Elige otro modelo u otro motor; el hilo conserva su memoria."],
      board: ["El tablero sigue el código.", "Rama, PR, CI y revisión de un segundo modelo en cada tarjeta."],
      plans: ["Descríbelo esta noche. Léelo mañana.", "Noyau divide el trabajo en partes y las ejecuta mientras duermes."],
      multi: ["Cuatro paneles, como quieras.", "Hilos de distintos proyectos y un módulo al lado."],
      browser: ["El agente maneja un navegador real.", "Lo ves en directo, fijas una nota o tomas el volante."],
    },
  },
};
