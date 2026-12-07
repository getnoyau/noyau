// SPDX-License-Identifier: AGPL-3.0-only
// Spanish copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Código abierto · Autoalojado · Gratis", title: "Dirige todos tus agentes de IA desde un solo panel.", accent: "un solo panel", lead: "Claude Code, Codex, Gemini y más de 25 motores trabajan codo con codo en tu propia máquina. Síguelos, aprueba lo importante y publica, desde tu escritorio o desde el móvil." },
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
    section: { kicker: "El producto", title: "Míralo en acción.", accent: "Escena a escena.", lead: "Es la interfaz real, dibujada en directo: tus agentes, su avance y las decisiones que te esperan." },
    label: "Noyau, escena a escena", play: "Reproducir", pause: "Pausa",
    tabs: [["cockpit", "Panel"], ["models", "Cualquier motor"], ["board", "Tablero con Git"], ["plans", "Planes nocturnos"], ["multi", "Multichat"], ["browser", "Navegador de misión"]],
    caps: {
      cockpit: ["Todos los agentes, un solo panel.", "El hilo en el centro; su plan y sus cambios al lado."],
      models: ["Cambia de motor a mitad del hilo.", "Elige otro modelo u otro motor; el hilo conserva su memoria."],
      board: ["El tablero sigue el código.", "Rama, PR, CI y revisión de un segundo modelo en cada tarjeta."],
      plans: ["Descríbelo esta noche. Léelo mañana.", "Noyau divide el trabajo en partes y las ejecuta mientras duermes."],
      multi: ["Cuatro paneles, como quieras.", "Hilos de distintos proyectos y un módulo al lado."],
      browser: ["El agente maneja un navegador real.", "Lo ves en directo, fijas una nota o tomas el volante."],
    },
    you: "tú", today: "Hoy", message: "Mensaje", effort: "alto", agentsLabel: "Agentes",
    status: { working: "trabajando", waiting: "te espera", done: "hecho" },
    agents: { checkout: "Pago en un toque", e2e: "Pruebas end-to-end", a11y: "Accesibilidad", billing: "Facturación Stripe", api: "API pública v2", articles: "Artículos de lanzamiento" },
    cockpit: { ask: "Añade Apple Pay y Google Pay al pago. Deja la tarjeta como alternativa.", reply: "Una sola PaymentSheet para los tres métodos, con el botón nativo de cada plataforma. Ahora escribo las pruebas.", done: "Hecho y probado en iPhone y Pixel, modo oscuro incluido.", overview: "Vista general", history: "Historial", plan: "Plan", steps: ["Leer el flujo de pago", "Añadir una PaymentSheet común", "Conectar Apple Pay y Google Pay", "Lanzar las pruebas end-to-end"], pending: "Te espera", question: "¿Las cancelaciones tardías deben reembolsar la tarifa de servicio?", later: "Más tarde", answer: "Responder", answered: "respondida", changes: "Cambios" },
    models: { progress: "Los planes anuales ya están. Notas de crédito prorrateadas: 14 de 22 casos cubiertos.", switchHint: "Mismo hilo, misma memoria: el siguiente motor sigue donde se quedó el anterior.", more: "Más opciones", switched: "Ahora en Codex", kept: "Memoria y contexto conservados", resume: "Sigo en el caso 15: reembolsos tras un cambio de plan y luego las facturas.", memory: "Conservado", notes: ["Plan y preguntas abiertas", "Archivos tocados en esta rama", "Lecciones y convenciones del proyecto"], hint: "Cada motor lee el mismo hilo y la misma memoria del proyecto." },
    board: { board: "Tablero", list: "Lista", missions: "Misiones", dev: "Desarrollador", plain: "Palabras sencillas", cols: ["Por hacer", "En curso", "Por revisar", "Hecho"], tags: ["a11y", "contenido"], cards: ["Apple Pay y Google Pay", "Lector de pantalla", "Borrador del artículo", "Paginar API v2", "Planes anuales", "Facturas PDF"], reviewing: "En revisión", approved: "Aprobada", checking: "En verificación", ok: "Todo bien", merged: "fusionado", shipped: "Publicado", plainWorking: "Cambios en curso", plainReady: "Cambios listos · comprobaciones superadas" },
    plans: { overnight: "Esta noche", all: "Todos los planes", title: "API pública v2, de principio a fin", running: "En curso", window: "23:00 → 07:00", autonomous: "Avanza sin preguntar", engines: "Claude y Codex", parts: ["Paginación por cursor", "Cabeceras de rate limit", "Referencia OpenAPI", "Ejemplos de SDK", "Entrada del changelog"], status: { done: "Hecho", run: "En curso", review: "En revisión", todo: "En espera" }, pace: "La franja de esta noche", paceNote: "3 de 5 partes hechas", morning: "Tu resumen de la mañana está listo", morningNote: "4 partes hechas, 1 por revisar" },
    multi: { layout: "Disposición", addModule: "Módulo", module: "Tablero", cardA: "Referencia OpenAPI", cardB: "Límites de peticiones", cells: [["Adapta el botón de pago al modo oscuro", "Los botones nativos ya siguen el tema del sistema en ambas plataformas."], ["Redacta el correo de reembolso", "Borrador listo, con el importe prorrateado y la próxima fecha de cobro."], ["Convierte las notas de versión en un post", ""]] },
    browser: { live: "En directo", drives: "El agente maneja", you: "Tú manejas", mission: "Misión", goal: "Revisa la página de lanzamiento en el móvil y arregla lo que falle.", steps: ["Página de lanzamiento abierta a 390 px", "Clic en «Prueba gratis»", "Botón encontrado bajo el pliegue", "Moviéndolo encima de los precios"], note: "Mantén el botón verde", takeOver: "Tomar el control" },
    phone: { notif: "espera tu visto bueno: git merge", now: "ahora", ask: "Fusiona el pago en un toque cuando pase la revisión.", review: "La revisión pasó en Codex. Te preguntaré antes de fusionar.", permission: "permiso", request: "El agente pide ejecutar:", allow: "Permitir", deny: "Denegar", allowed: "permitido", merged: "Fusionado como" },
  },
};
