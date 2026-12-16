// SPDX-License-Identifier: AGPL-3.0-only
// Portuguese copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "O espaço de trabalho auto-hospedado para seus agentes de IA.", accent: "espaço de trabalho auto-hospedado", lead: "Claude Code, Codex e mais de 25 motores, na sua máquina." },
    demo: "Testar a demo",
    platforms: { web: "App web no celular" },
    points: { engines: "Suas assinaturas, qualquer motor.", review: "Um segundo modelo confere o trabalho.", browser: "Agentes que usam a web." },
    trust: ["Open source", "Auto-hospedado", "Zero telemetria"],
  },
  scenes: {
    label: "Noyau, cena por cena", play: "Reproduzir", pause: "Pausar",
    caps: {
      merge: "Uma tela para todos eles.",
      away: "Eles trabalham enquanto você está fora.",
      quota: "Sem cota? Próxima conta.",
      handoff: "Os agentes passam o trabalho adiante.",
      phone: "Do seu celular.",
    },
    mergeLead: "Cada agente, seu motor, sua cota e o que ele espera, em um só lugar. Responda do computador ou do celular.",
    states: { working: "Trabalhando", waiting: "Espera você", done: "Pronto" },
    chat: { ask: "Adicione Apple Pay ao checkout.", did: "Pronto. 48 testes passam.", ship: "Pode publicar.", shipped: "Pull request aberto, CI verde." },
    plan: ["Exportar as faturas", "Escrever os testes", "Revisar o código", "Abrir o pull request"],
    quota: { before: "14 testes passam. Seguindo.", note: "A cota de Pessoal acabou. Mudança para Equipe.", after: "Mesma conversa, mesma memória. Continuando.", accounts: ["Pessoal", "Equipe"] },
    handoff: { ask: "A página da documentação está no ar. Pode testar?", reply: "Os dois exemplos funcionam." },
    phone: { ask: "Rodar o teste de pagamento?", allow: "Permitir", deny: "Recusar", reply: "Rodando agora." },
  },
};
