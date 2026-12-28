// SPDX-License-Identifier: AGPL-3.0-only
// Portuguese copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "O espaço de trabalho auto-hospedado para seus agentes de IA.", accent: "espaço de trabalho auto-hospedado", lead: "Claude Code, Codex e mais de 25 motores, na sua máquina." },
    demo: "Testar a demo",
    platforms: { web: "App web no celular" },
    points: { engines: "Suas assinaturas, qualquer motor.", review: "Um segundo modelo confere o trabalho.", browser: "Agentes que usam a web." },
    trust: ["Open source", "Auto-hospedado", "Zero telemetria"],
    now: {
      computer: {
        title: "Seus agentes usam o seu computador, como você usaria.",
        points: ["Qualquer app, qualquer configuração do sistema.", "Supervisionado: você aprova um plano. Ou autônomo.", "Mexeu o mouse e a tela volta a ser sua.", "Captchas e logins vêm até você, até no celular."],
        note: "Desativado por padrão. Linux e macOS; ainda não com a instalação padrão no Windows.",
        cta: "Controle do computador",
      },
      voice: { title: "Fale com o Noyau.", text: "Abre páginas, responde com seus dados e oferece um agente para o resto." },
      playbooks: { title: "Trabalho que se confere sozinho.", text: "Playbooks verificam cada passo e retomam depois de uma falha. Missões nunca travam." },
      plugins: { title: "Plugins, como o Social.", text: "Contas, calendário de publicação, auditoria e tendências, em um só plugin." },
      soon: "Vídeo em breve",
    },
  },
  scenes: {
    label: "Noyau, cena por cena", play: "Reproduzir", pause: "Pausar", seek: "Posição na cena", speed: "Velocidade dobrada",
    tabs: { merge: "Uma tela", tasks: "Tarefas", flows: "Fluxos", away: "De madrugada", quota: "Cotas", handoff: "Repasses", notes: "Notas", plugins: "Plugins", team: "Equipe", phone: "Celular" },
    caps: {
      merge: "Uma tela para todos eles.",
      tasks: "Seus tickets, feitos pelos seus agentes.",
      flows: "Defina o objetivo, as etapas seguem.",
      away: "Eles trabalham enquanto você está fora.",
      quota: "Sem cota? Próxima conta.",
      handoff: "Os agentes passam o trabalho adiante.",
      notes: "Suas notas do Obsidian, nos dois sentidos.",
      plugins: "Adicione só o que precisa.",
      team: "A equipe toda, um só Noyau.",
      phone: "Do seu celular.",
    },
    says: {
      merge: ["Cinco terminais abertos.", "O Noyau *reúne* todos.", "Tudo em *uma tela*."],
      tasks: ["Escreva a tarefa.", "Coloque-a *em andamento*.", "Branch, PR e testes *no cartão*.", "Um segundo modelo *vê o erro*."],
      flows: ["Escolha *um objetivo*.", "Aplique *ao seu projeto*.", "As etapas *seguem em ordem*.", "A última palavra *é sua*."],
      away: ["Descreva *o trabalho*.", "O Noyau *divide*.", "Avança *durante a noite*.", "De manhã, *o relatório*."],
      quota: ["Cota *esgotada*?", "O Noyau passa *para a próxima conta*.", "A memória *vai junto*.", "Suas cotas, *ao vivo*."],
      handoff: ["Monte *uma equipe*.", "Os agentes *se escrevem*.", "Você vê *cada mensagem*."],
      notes: ["Escreva no *Obsidian*.", "A nota chega *ao Noyau*.", "Conecte *seu cofre* uma vez.", "Sincroniza *nos dois sentidos*."],
      plugins: ["Precisa de *algo mais*?", "Adicione *um plugin*.", "Ativo *na hora*."],
      team: ["Alguém *se cadastra*.", "Escolha *as permissões*.", "Aprove.", "A equipe toda, *um só Noyau*."],
      phone: ["Um agente *espera sua resposta*.", "Um toque *basta*.", "O trabalho *continua*.", "O computador *acompanha*."],
    },
  },
};
