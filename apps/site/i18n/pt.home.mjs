// SPDX-License-Identifier: AGPL-3.0-only
// Brazilian Portuguese copy of the homepage and its scene player, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "Open source · Auto-hospedado · Multiusuário", title: "O espaço de trabalho auto-hospedado para seus agentes de IA.", accent: "espaço de trabalho auto-hospedado", lead: "Rode Claude Code, Codex e mais de 25 motores de IA na sua máquina — sozinho ou em equipe, do computador ao celular." },
    jobs: {
      kicker: "Feito para o trabalho", title: "Do primeiro prompt", accent: "ao branch mesclado.",
      lead: "Desenvolvedores veem branches, pull requests e CI. O resto do time vê o mesmo progresso em palavras simples: quem decide é o perfil escolhido na instalação.",
      items: {
        board: ["Quadro", "Cada cartão conhece seu branch.", "Branch, pull request, CI e revisão aparecem no cartão enquanto o agente trabalha, e o cartão anda sozinho."],
        plans: ["Planos", "Deixe o trabalho para a noite.", "Descreva a tarefa, confira as partes e o Noyau executa tudo dentro do horário que você definir."],
        review: ["Revisão", "Um segundo modelo confere o trabalho.", "Outro motor revisa cada mudança antes de chegar a você e organiza o que corrigir por gravidade."],
        browser: ["Navegador de missão", "Agentes que usam a web.", "O agente comanda um navegador de verdade enquanto você assiste. Deixe uma nota na página ou assuma com um clique."],
        multichat: ["Multichat", "Quatro conversas, uma tela.", "Acompanhe agentes de vários projetos lado a lado, com notas, o quadro ou sua agenda no painel ao lado."],
        team: ["Equipe", "Um servidor para a equipe toda.", "Contas, SSO e sandboxes no seu próprio hardware. Cada um tem seus agentes; as chaves ficam com você."],
      },
    },
    trust: {
      kicker: "É seu de verdade", title: "Nada de confiar no escuro.", accent: "Confira você mesmo.",
      items: [
        ["Auto-hospedado", "O Noyau roda na sua máquina ou no seu servidor. Seu código, prompts e memória nunca passam pelos nossos."],
        ["Open source", "AGPL-3.0. Leia cada linha, faça um fork ou audite antes de instalar."],
        ["Assinado", "Apps desktop assinados e notarizados, tags de release assinadas e um instalador que recusa qualquer coisa sem assinatura."],
        ["Grátis", "Todos os recursos são grátis no seu próprio hardware. O Noyau Connect, acesso remoto sem VPN, é a única opção paga."],
      ],
    },
    compareCta: "Ver a comparação completa",
  },
  scenes: {
    section: { kicker: "O produto", title: "Veja funcionando.", accent: "Cena por cena." },
    label: "Noyau, cena por cena", play: "Reproduzir", pause: "Pausar",
    tabs: [["cockpit", "Agentes"], ["models", "Qualquer motor"], ["board", "Quadro com Git"], ["plans", "Planos noturnos"], ["multi", "Multichat"], ["browser", "Navegador de missão"]],
    caps: {
      models: ["Troque de motor no meio da conversa.", "Escolha outro modelo ou motor; a conversa mantém a memória."],
      board: ["O quadro acompanha o código.", "Branch, PR, CI e a revisão de um segundo modelo em cada cartão."],
      plans: ["Descreva hoje à noite. Leia amanhã.", "O Noyau divide a tarefa em partes e executa enquanto você dorme."],
      multi: ["Quatro painéis, do jeito que quiser.", "Conversas de projetos diferentes, com um módulo ao lado."],
      browser: ["O agente comanda um navegador de verdade.", "Você assiste ao vivo, deixa uma nota ou assume o controle."],
    },
  },
};
