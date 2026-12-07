// SPDX-License-Identifier: AGPL-3.0-only
// Brazilian Portuguese copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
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
    section: { kicker: "O produto", title: "Veja funcionando.", accent: "Cena por cena.", lead: "Esta é a interface real, desenhada ao vivo: seus agentes, o progresso deles e as decisões que esperam por você." },
    label: "Noyau, cena por cena", play: "Reproduzir", pause: "Pausar",
    tabs: [["cockpit", "Cockpit"], ["models", "Qualquer motor"], ["board", "Quadro com Git"], ["plans", "Planos noturnos"], ["multi", "Multichat"], ["browser", "Navegador de missão"]],
    caps: {
      cockpit: ["Todos os agentes, um só cockpit.", "A conversa no centro, o plano e as mudanças ao lado."],
      models: ["Troque de motor no meio da conversa.", "Escolha outro modelo ou motor; a conversa mantém a memória."],
      board: ["O quadro acompanha o código.", "Branch, PR, CI e a revisão de um segundo modelo em cada cartão."],
      plans: ["Descreva hoje à noite. Leia amanhã.", "O Noyau divide a tarefa em partes e executa enquanto você dorme."],
      multi: ["Quatro painéis, do jeito que quiser.", "Conversas de projetos diferentes, com um módulo ao lado."],
      browser: ["O agente comanda um navegador de verdade.", "Você assiste ao vivo, deixa uma nota ou assume o controle."],
    },
    you: "você", today: "Hoje", message: "Mensagem", effort: "alto", agentsLabel: "Agentes",
    status: { working: "trabalhando", waiting: "esperando você", done: "pronto" },
    agents: { checkout: "Checkout em um toque", e2e: "Testes end-to-end", a11y: "Acessibilidade", billing: "Cobrança Stripe", api: "API pública v2", articles: "Artigos de lançamento" },
    cockpit: { ask: "Adicione Apple Pay e Google Pay ao checkout. Mantenha o cartão como alternativa.", reply: "Um único PaymentSheet para os três métodos, botão nativo em cada plataforma. Escrevendo os testes agora.", done: "Pronto e testado no iPhone e no Pixel, modo escuro incluído.", overview: "Visão geral", history: "Histórico", plan: "Plano", steps: ["Ler o fluxo de checkout", "Adicionar um PaymentSheet compartilhado", "Ligar Apple Pay e Google Pay", "Rodar os testes end-to-end"], pending: "Esperando você", question: "Cancelamentos tardios devem reembolsar a taxa de serviço?", later: "Depois", answer: "Responder", answered: "respondido", changes: "Mudanças" },
    models: { progress: "Planos anuais prontos. Notas de crédito proporcionais: 14 de 22 casos cobertos.", switchHint: "Mesma conversa, mesma memória: o próximo motor continua de onde o anterior parou.", more: "Mais opções", switched: "Agora no Codex", kept: "Memória e contexto mantidos", resume: "Continuando no caso 15: reembolsos após troca de plano, depois as faturas.", memory: "Mantido", notes: ["Plano e questões em aberto", "Arquivos alterados neste branch", "Lições e convenções do projeto"], hint: "Todo motor lê a mesma conversa e a mesma memória do projeto." },
    board: { board: "Quadro", list: "Lista", missions: "Missões", dev: "Desenvolvedor", plain: "Palavras simples", cols: ["A fazer", "Em andamento", "Para revisar", "Concluído"], tags: ["a11y", "conteúdo"], cards: ["Apple Pay e Google Pay", "Teste de leitor de tela", "Rascunho do lançamento", "Paginar a API v2", "Planos anuais", "Faturas em PDF"], reviewing: "Em revisão", approved: "Aprovado", checking: "Em verificação", ok: "Tudo certo", merged: "mesclado", shipped: "Entregue", plainWorking: "Mudanças em andamento", plainReady: "Mudanças prontas · verificações ok" },
    plans: { overnight: "Noturno", all: "Todos os planos", title: "API pública v2, de ponta a ponta", running: "Em execução", window: "23:00 → 07:00", autonomous: "Roda sem perguntar", engines: "Claude e Codex", parts: ["Paginação por cursor", "Headers de rate limit", "Referência OpenAPI", "Exemplos de SDK", "Entrada no changelog"], status: { done: "Pronto", run: "Em andamento", review: "Em revisão", todo: "Aguardando" }, pace: "O horário desta noite", paceNote: "3 de 5 partes prontas", morning: "Seu resumo da manhã está pronto", morningNote: "4 partes prontas, 1 para revisar" },
    multi: { layout: "Layout", addModule: "Módulo", module: "Quadro", cardA: "Referência OpenAPI", cardB: "Rate limits", cells: [["Deixe o botão de pagamento no modo escuro", "Os botões nativos agora seguem o tema do sistema nas duas plataformas."], ["Escreva o e-mail de reembolso", "Rascunho pronto, com o valor proporcional e a próxima data de cobrança."], ["Transforme as notas de versão em um post", ""]] },
    browser: { live: "Ao vivo", drives: "O agente comanda", you: "Você comanda", mission: "Missão", goal: "Verifique a página de lançamento no celular e corrija o que quebrar.", steps: ["Abri a página de lançamento em 390 px", "Cliquei em “Começar teste grátis”", "O botão está abaixo da dobra", "Movendo para cima da tabela de preços"], note: "Mantenha o botão verde", takeOver: "Assumir" },
    phone: { notif: "precisa do seu OK: git merge", now: "agora", ask: "Faça o merge do checkout em um toque quando a revisão passar.", review: "A revisão passou no Codex. Vou perguntar antes do merge.", permission: "permissão", request: "O agente pede para executar:", allow: "Permitir", deny: "Negar", allowed: "permitido", merged: "Mesclado como" },
  },
};
