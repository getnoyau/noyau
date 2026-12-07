// SPDX-License-Identifier: AGPL-3.0-only
// Brazilian Portuguese SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "Comparar",
  navUsecases: "Casos de uso",
  sourcesTitle: "Fontes verificadas (novembro de 2026)",
  faqTitle: "Perguntas frequentes",
  homeCitable: "O Noyau é uma central de comando gratuita, de código aberto (AGPL-3.0) e auto-hospedada para agentes de programação com IA. Ele roda Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi e agentes ACP no tmux, na sua máquina, dá a cada agente uma memória persistente que o acompanha de um motor para outro e permite acompanhar e comandar todos os agentes pelo computador ou pelo celular.",
  compareHub: {
    title: "Noyau vs Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code e Cursor Cloud Agents",
    description: "Comparativos honestos e checados do Noyau com Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code e Cursor Cloud Agents: arquitetura, CLIs de agentes, memória entre motores, SSO OIDC multiusuário, sandbox e licenças.",
    eyebrow: "Comparativos",
    h1: "Como o Noyau se compara às alternativas.",
    lead: "Cada ferramenta auto-hospedada resolve um problema diferente. Abaixo estão comparativos verificáveis, baseados na documentação pública de cada projeto em novembro de 2026.",
    citable: "Escolha Open WebUI ou LibreChat para chat web com APIs ou Ollama. Escolha T3 Code ou Paseo para um app focado em programação, ou o Timon para uma estação de trabalho de agentes pensada para um único desenvolvedor. Escolha o Noyau quando você quiser agentes persistentes no tmux que conversam entre si, executam missões agendadas e mantêm uma só memória entre motores, uma sandbox Linux para cada membro da equipe e um espaço de trabalho auto-hospedado compartilhado (notas, tarefas em Kanban, arquivos compartilhados, gateway /v1).",
    cardsTitle: "Comparativos detalhados",
    cards: [
      {
        key: "open-webui",
        title: "Noyau vs Open WebUI",
        summary: "Cockpit de CLIs de agentes vs plataforma madura e auto-hospedada de chat com modelos, com Open Terminal.",
      },
      {
        key: "t3-code",
        title: "Noyau vs T3 Code",
        summary: "Servidor multiusuário com memória entre motores e sandbox bwrap vs app focado em programação sob licença MIT.",
      },
      {
        key: "timon",
        title: "Noyau vs Timon",
        summary: "Multiusuário gratuito, SSO e uma sandbox por membro vs uma estação de trabalho caprichada para um só usuário, com plano Pro para equipes.",
      },
      {
        key: "librechat",
        title: "Noyau vs LibreChat",
        summary: "Orquestração de agentes de programação de terminal no tmux vs interface de chat multiprovedor centrada em APIs.",
      },
      {
        key: "paseo",
        title: "Noyau vs Paseo",
        summary: "Sandbox multiusuário e memória entre motores vs relay criptografado e registro de plugins.",
      },
      {
        key: "orca",
        title: "Noyau vs Orca",
        summary: "Espaço de trabalho tranquilo com memória entre motores e servidor multiusuário vs IDE de worktrees denso.",
      },
      {
        key: "claude-code",
        title: "Noyau vs só o Claude Code",
        summary: "Espaço de trabalho auto-hospedado multimotor vs Claude Code com o Remote Control e o app Claude da Anthropic.",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau vs Cursor Cloud Agents",
        summary: "Agentes na sua própria máquina com as suas assinaturas vs VMs na nuvem do fornecedor cobradas por uso (agora Grok Build).",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "O que cada CLI de agente de programação ganha dentro do Noyau: contas, cotas em tempo real, troca ao atingir o limite, passagem de memória, retomada.",
      },
    ],
    faq: [
      [
        "Existe uma alternativa open source ao Open WebUI para CLIs de agentes de programação?",
        "O Noyau é uma central de comando open source (AGPL-3.0) feita especificamente para CLIs de agentes de programação (Claude Code, Codex, Gemini CLI, OpenCode), e não para APIs de chat com modelos. O Open WebUI continua mais forte em chat geral com modelos e RAG, enquanto o Noyau se concentra em sessões de agentes no tmux, memória compartilhada, worktrees do git e controle pelo celular.",
      ],
      [
        "O Noyau substitui o Claude Code, o Codex ou o Gemini CLI?",
        "Não. O Noyau inicia e supervisiona as CLIs oficiais já instaladas na sua máquina, usando as assinaturas ou chaves de API que você já tem, e transforma cada sessão do tmux em uma conversa legível com acesso ao terminal ao vivo.",
      ],
      [
        "Por que o Noyau inclui um gateway de modelos se ele roda CLIs de agentes?",
        "O gateway /v1 do Noyau permite que outras ferramentas locais (OpenCode, Continue, Cline, Aider ou scripts) compartilhem seus modelos do Ollama, vLLM, LiteLLM ou LM Studio por meio de chaves ny_ por usuário, com limites de requisições e de tokens.",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau vs Open WebUI · Comparativo honesto",
      description: "Compare Noyau e Open WebUI com fatos verificáveis: CLIs de agentes vs chat com modelos, Open Terminal, sandbox multiusuário, pool de cotas, gateway de modelos e licenças.",
      eyebrow: "Noyau vs Open WebUI",
      h1: "Noyau vs Open WebUI",
      lead: "O Open WebUI é o chat web auto-hospedado de referência para o Ollama e modelos compatíveis com a OpenAI. O Noyau é uma central de comando auto-hospedada feita especificamente para CLIs de agentes de programação de terminal.",
      citable: "Resumindo: o Open WebUI se destaca no chat com APIs de modelos locais e na nuvem, em RAG e nas Tools/Functions da comunidade; o Noyau se destaca em rodar agentes de programação de terminal (Claude Code, Codex, Gemini CLI, OpenCode) no tmux, com troca automática de conta ao atingir a cota, memória compartilhada entre motores, worktrees do git e sandbox Linux bwrap gratuita para cada membro.",
      head: ["Recurso", "Noyau", "Open WebUI"],
      rows: [
        ["Foco principal", "Central de comando para CLIs de agentes de programação com IA no tmux", "Plataforma auto-hospedada de chat com IA, com RAG, Tools e Open Terminal"],
        [
          "CLIs de programação compatíveis",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, ACP, comandos personalizados",
          "Codex, Claude Code, Pi e agentes ACP via Open Terminal",
        ],
        ["Pool de contas por cota", "Troca automática para outra conta ou outro motor ao atingir o limite da cota", "Não documentado"],
        ["Memória entre motores", "Memória persistente por agente, guardada no Noyau e relida após a troca", "Troca de modelo dentro de uma conversa"],
        [
          "Multiusuário e sandbox",
          "Papéis, log de auditoria e sandbox Linux bwrap por membro incluídos (AGPL-3.0)",
          "Papéis RBAC; Open Terminal multiusuário em contêiner único (gratuito), contêineres separados por usuário (Terminals) exigem licença Enterprise",
        ],
        [
          "Git e espaço de trabalho",
          "Worktrees do git por agente, diffs, rascunho de PRs, notas, tarefas, mapa de serviços ao vivo",
          "Foco em chat, bases de conhecimento, prompts do workspace e Tools",
        ],
        [
          "Gateway de modelos (/v1)",
          "Sim (formatos OpenAI e Anthropic, chaves ny_ e limites por usuário)",
          "Sim (proxy/pipelines compatíveis com Ollama e OpenAI)",
        ],
        ["Licença", "AGPL-3.0 (licença comercial opcional)", "Open WebUI License (BSD-3 com cláusula de marca)"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Você já paga assinaturas do Claude Code, Codex ou Gemini CLI e quer comandá-las pelo computador ou pelo celular.",
        "Você quer que os agentes continuem trabalhando quando uma conta atinge a janela de cota de 5 horas ou de 7 dias.",
        "Você precisa de sandboxes Linux bwrap isoladas para cada membro da equipe sem licença Enterprise.",
      ],
      otherWinsTitle: "Quando o Open WebUI sai na frente",
      otherWins: [
        "Você quer principalmente uma interface rica no estilo ChatGPT sobre o Ollama ou modelos via API, com RAG de documentos e geração de imagens.",
        "Você quer um ecossistema grande e maduro de Tools, Functions e Pipelines da comunidade.",
        "Você prefere uma licença permissiva no estilo BSD-3 (sujeita à cláusula de marca) à AGPL-3.0.",
      ],
      faq: [
        [
          "O Noyau pode substituir o Open WebUI para modelos locais do Ollama?",
          "Sim, para agentes de programação e consumidores locais de API, via gateway /v1 do Noyau e OpenCode, embora o Open WebUI ofereça uma interface mais completa de chat geral, RAG e biblioteca de prompts para o uso diário com modelos.",
        ],
        [
          "Como o Open Terminal do Open WebUI se compara ao Noyau?",
          "O Open Terminal adiciona CLIs de agentes dentro do Open WebUI (com workspaces em contêiner único gratuitos e contêineres separados por usuário via Terminals, sob a licença Enterprise). O Noyau faz das CLIs de agentes seu elemento central, com persistência no tmux, cartões de conversa estruturados, troca entre várias contas e vários motores, memória compartilhada entre motores e sandbox bwrap sob AGPL-3.0.",
        ],
      ],
      sources: [
        ["Open WebUI no GitHub", "https://github.com/open-webui/open-webui"],
        ["Licença do Open WebUI", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals Multi-User", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["Por que o Noyau (EN)", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau vs T3 Code · Comparativo honesto",
      description: "Compare Noyau e T3 Code: MIT vs AGPL-3.0, troca de motor com memória compartilhada, sandbox bwrap multiusuário, notas/tarefas e apps para celular.",
      eyebrow: "Noyau vs T3 Code",
      h1: "Noyau vs T3 Code",
      lead: "O Noyau e o T3 Code reúnem agentes de programação com IA em um espaço de trabalho unificado. O T3 Code foca em uma experiência de programação rápida e enxuta. O Noyau amplia o espaço de trabalho dos agentes com memória persistente, conhecimento do projeto, monitoramento da infraestrutura e administração multiusuário. Escolha a ferramenta que combina com o seu jeito de trabalhar.",
      citable: "Resumindo: o T3 Code (MIT) é um app de programação rápido e enxuto, com worktrees do Git, diffs, delegação entre motores e acesso remoto pelo T3 Connect. O Noyau (AGPL-3.0) é um espaço de trabalho de agentes auto-hospedado que adiciona agentes persistentes no tmux, missões agendadas, mensagens entre agentes, memória compartilhada entre motores, sandbox Linux multiusuário, notas e tarefas, e um gateway de modelos /v1.",
      head: ["Recurso", "Noyau", "T3 Code"],
      rows: [
        [
          "Arquitetura",
          "Servidor auto-hospedado (sessões tmux persistentes, systemd ou Docker) com app web/PWA e app desktop Electron; apps para iPhone e Android nas lojas aguardando revisão",
          "App desktop (macOS, Windows, Linux), app web e apps para iOS/Android publicados, para um servidor local ou remoto",
        ],
        [
          "CLIs de agentes",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, agentes ACP, comandos personalizados",
          "Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, qualquer agente ACP",
        ],
        [
          "Orquestração de agentes",
          "Planos com execuções noturnas no ritmo das cotas, missões agendadas e cron, mensagens entre agentes, revisão por um segundo modelo, quadros de acompanhamento",
          "Conversas de programação com delegação entre motores; tarefas agendadas; fluxos no Labs (retomada após reinício, agendamentos, webhooks, aprovações)",
        ],
        [
          "Troca de motor e memória",
          "Memória persistente por agente no Noyau, relida após a troca de motor",
          "Passagem portátil do histórico entre provedores, com orçamento",
        ],
        [
          "Várias contas por motor",
          "Várias contas por motor, cotas ao vivo, troca automática ao atingir o limite",
          "Uma conta de trabalho e uma pessoal; sem troca automática, por escolha",
        ],
        [
          "Navegador integrado",
          "Um navegador por missão que você pode assumir, anotar e gravar",
          "Navegador de pré-visualização ao lado da conversa, com anotações e gravações",
        ],
        [
          "Multiusuário e sandbox",
          "Contas multiusuário, papéis, passkeys, log de auditoria; no Linux, sandbox bwrap + Landlock",
          "Política gerenciada por máquina e links de convidado",
        ],
        [
          "Espaço de trabalho e operações",
          "Notas (importação do Obsidian/Notion), tarefas em Kanban, arquivos compartilhados, mapa ao vivo da máquina e dos serviços",
          "Focado em sessões de programação, worktrees do Git e diffs",
        ],
        ["IA e controle por voz", "Barra de comandos com IA no Ctrl+K e ditado por voz", "Entrada por voz"],
        [
          "Gateway de modelos e modelos locais",
          "Gateway /v1 OpenAI e Anthropic com chaves ny_ por usuário e limites diários; Ollama e modelos locais",
          "Sem modelos locais; acesso MCP para agentes externos",
        ],
        ["Dados de uso", "Sem telemetria", "Eventos básicos de uso ativados por padrão, desativáveis com DO_NOT_TRACK=1"],
        ["Licença", "AGPL-3.0 (licença comercial opcional)", "MIT"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Você quer agentes que continuam rodando na sua máquina, colaboram entre si, executam missões agendadas e mantêm a memória quando trocam de motor.",
        "Você quer um único espaço de trabalho auto-hospedado para a sua equipe: sandboxes Linux, log de auditoria, notas, tarefas em Kanban, arquivos compartilhados e um gateway /v1.",
        "Você quer comandar seus agentes pelo computador ou pelo celular, com uma só memória compartilhada entre motores.",
        "Você já usa o T3 Code ou o Timon: o Noyau importa a sua configuração (veja o guia de importação).",
      ],
      otherWinsTitle: "Quando o T3 Code sai na frente",
      otherWins: [
        "Você prefere uma licença MIT permissiva e uma interface dedicada à programação.",
        "Você quer o acesso remoto do T3 Connect (gratuito até 3 hosts), com binários desktop prontos para instalar e apps para iOS/Android publicados nas lojas.",
        "Você quer uma experiência de programação rápida e enxuta, sem módulos extras de espaço de trabalho.",
      ],
      faq: [
        [
          "Como o Noyau gerencia várias contas e motores?",
          "Você pode conectar várias contas por motor (como Claude ou Codex) e escolher, por perfil, se um agente passa para a próxima conta ou muda para outro motor, relendo a sua memória compartilhada.",
        ],
        [
          "O Noyau oferece worktrees do git e delegação entre agentes como o T3 Code?",
          "Sim. Cada agente no Noyau pode trabalhar em uma worktree do git isolada, no seu próprio branch, e os agentes podem trocar mensagens, criar forks e delegar tarefas uns aos outros.",
        ],
        [
          "Posso migrar do T3 Code para o Noyau?",
          "Sim. O Noyau importa uma configuração do T3 Code ou do Timon; o guia de importação lista o que é transferido.",
        ],
      ],
      sources: [
        ["T3 Code no GitHub", "https://github.com/pingdotgg/t3code"],
        ["FAQ do T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["Documentação do provedor Claude no T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["Acesso remoto do T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["Dados de uso do produto T3 Code", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["Importe sua configuração do Timon ou do T3 Code (EN)", "/docs/import-timon-t3-code/"],
        ["Por que o Noyau (EN)", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau vs Timon · Comparativo honesto",
      description: "Compare Noyau e Timon com fatos verificáveis: duas estações de trabalho de agentes sob AGPL-3.0, multiusuário gratuito com SSO e uma sandbox por membro vs um plano Pro, pipelines de revisão, execuções noturnas e acesso pelo celular.",
      eyebrow: "Noyau vs Timon",
      h1: "Noyau vs Timon",
      lead: "O Timon e o Noyau são próximos: os dois são AGPL-3.0, os dois rodam na sua máquina as CLIs de agentes que você já paga, com quadro Kanban, uma worktree do git por tarefa, um segundo modelo para revisar, execuções noturnas e uma alternativa quando uma cota acaba. A diferença está em para quem é a versão gratuita e em até onde cada um vai além de um único desenvolvedor.",
      citable: "Resumindo: o Timon (AGPL-3.0 com exceção para plugins, CLA, marcas reservadas) é uma estação de trabalho de agentes caprichada para Windows, macOS e Linux, com um orquestrador, um pipeline de código, revisão e merge, fluxos visuais, uma extensão para o Chrome e plugins assinados; o plano gratuito é um usuário em uma máquina, e o multiusuário com papéis faz parte de um plano Pro cujo preço ainda não foi publicado. O Noyau (AGPL-3.0, licença comercial opcional) oferece de graça multiusuário com papéis, SSO OIDC, passkeys e uma sandbox Linux por membro, mantém uma só memória por agente entre motores e, desde a v0.306.0, também tem Planos com execuções noturnas, revisão por um segundo modelo, um navegador por missão e o Multichat.",
      head: ["Recurso", "Noyau", "Timon"],
      rows: [
        [
          "Arquitetura",
          "Servidor auto-hospedado (sessões tmux persistentes, systemd ou Docker), app web instalável no celular, app desktop",
          "Daemon em segundo plano (systemd, launchd ou tarefa agendada do Windows) com app desktop e interface web",
        ],
        [
          "CLIs de agentes",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, agentes ACP, comandos personalizados",
          "Claude Code, Codex, GitHub Copilot, Grok, opencode, Pi, Kimi, Ollama Cloud, Hermes, qualquer agente ACP, plugins de provedores",
        ],
        [
          "Planejamento e execuções noturnas",
          "Os Planos dividem um trabalho em partes ordenadas, cada uma com seu motor; rode agora ou à noite no ritmo das suas cotas, com um resumo pela manhã; missões agendadas e cron",
          "O orquestrador divide um trabalho em tarefas Kanban com um modelo por papel; rotinas, cron, webhooks do GitHub/GitLab, fluxos visuais, séries noturnas no ritmo das cotas",
        ],
        [
          "Revisão antes do merge",
          "O quadro mostra o branch, o pull request e as verificações de cada tarefa; revisão opcional por um segundo modelo",
          "Pipeline de código, revisão e merge: uma worktree por tarefa, um revisor em outro modelo, um merger que roda os testes",
        ],
        [
          "Memória e cotas",
          "Uma memória persistente por agente, relida após a troca de conta ou de motor; várias contas por motor com cotas ao vivo",
          "Memória dos agentes e um cofre local de notas injetados nas missões seguintes; a conversa passa para o próximo backend no limite da cota",
        ],
        [
          "Vários usuários",
          "Grátis: contas, papéis, SSO OIDC, passkeys, log de auditoria",
          "Plano gratuito: um usuário em uma máquina; multiusuário com papéis e grupos nos planos Pro e Cloud (preço não publicado)",
        ],
        [
          "Isolamento entre pessoas",
          "No Linux, os agentes e terminais de cada membro rodam na sua própria sandbox bwrap + Landlock",
          "Toda missão roda sob a conta do sistema do Timon; isolada pelo Landlock no Linux e pela sandbox do macOS, sem isolamento no Windows",
        ],
        [
          "Navegador e Multichat",
          "Um navegador por missão que você pode assumir, anotar e gravar; Multichat com notas, tarefas, arquivos e terminais ao lado dos agentes",
          "Navegador integrado isolado por missão, com anotações e gravações; grade Multichat de até nove agentes; extensão para o Chrome",
        ],
        [
          "Celular",
          "App web instalável com respostas por push, APK Android; apps para iPhone e Android nas lojas aguardando revisão",
          "Interface web no celular com notificações push; Telegram",
        ],
        [
          "Espaço de trabalho",
          "Notas, tarefas em Kanban, arquivos compartilhados, calendário, mapa ao vivo das máquinas e dos serviços, gateway /v1 OpenAI/Anthropic",
          "Cofre de notas, conectores Gmail/Calendar/Drive, widgets, páginas e temas vindos de plugins assinados",
        ],
        ["Dados de uso", "Sem telemetria", "Estatísticas de uso anônimas, ativadas por padrão, podem ser desativadas"],
        ["Licença", "AGPL-3.0 (licença comercial opcional)", "Apenas AGPL-3.0, com exceção para plugins; SDK e templates sob MIT; CLA"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Sua equipe precisa hoje de vários usuários, papéis, SSO OIDC e passkeys, sem esperar o preço de um plano pago.",
        "Os agentes de cada membro precisam ficar na sua própria sandbox Linux, longe dos arquivos e das chaves dos outros.",
        "Você quer que a memória de um agente o acompanhe quando ele troca de motor, e um gateway /v1 para as suas outras ferramentas.",
        "Você já usa o Timon ou o T3 Code: o Noyau importa a sua configuração (veja o guia de importação).",
      ],
      otherWinsTitle: "Quando o Timon sai na frente",
      otherWins: [
        "Você trabalha sozinho no Windows ou no macOS e quer um serviço nativo em segundo plano e um instalador verificado contra uma lista de versões assinada.",
        "Você quer um orquestrador com papéis nomeados (coder, reviewer, merger) e um canvas visual de fluxos com execuções que podem ser reproduzidas.",
        "Você quer uma extensão para o Chrome, acesso pelo Telegram, conectores Gmail/Calendar/Drive e um SDK de plugins publicado sob MIT no npm.",
      ],
      faq: [
        [
          "O Timon é gratuito para uma equipe?",
          "O plano gratuito do Timon é para um usuário em uma máquina. Contas multiusuário com papéis fazem parte dos planos Pro e Cloud, cujos preços não estavam publicados em dezembro de 2026. No Noyau, vários usuários com papéis, SSO OIDC, passkeys e uma sandbox por membro são gratuitos.",
        ],
        [
          "O Noyau é um fork do Timon?",
          "Não. São projetos independentes que usam os dois a AGPL-3.0 e controlam os dois as CLIs de agentes em que você já fez login; eles fazem escolhas diferentes sobre equipes, isolamento e memória.",
        ],
        [
          "Posso migrar do Timon para o Noyau?",
          "Sim. O Noyau importa uma configuração do Timon ou do T3 Code; o guia de importação lista o que é transferido.",
        ],
      ],
      sources: [
        ["Timon no GitHub (README)", "https://github.com/ai-timon/timon"],
        ["LICENSING.md do Timon", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["TRADEMARKS.md do Timon", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Preços do Timon", "https://timon-ai.com/pricing"],
        ["Timon: várias contas", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon: isolamento de missões", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon: privacidade", "https://docs.timon-ai.com/usage/privacy"],
        ["CHANGELOG do Timon", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["Importe sua configuração do Timon ou do T3 Code (EN)", "/docs/import-timon-t3-code/"],
        ["Changelog do Noyau (EN)", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau vs LibreChat · Comparativo honesto",
      description: "Compare Noyau e LibreChat: orquestração de CLIs locais de agentes de programação no tmux vs chat auto-hospedado com várias APIs, MCP, sandbox e preços.",
      eyebrow: "Noyau vs LibreChat",
      h1: "Noyau vs LibreChat",
      lead: "O LibreChat é um chat web versátil, sob licença MIT, para APIs de modelos de IA. O Noyau é uma central de comando para agentes de programação de terminal rodando na sua máquina.",
      citable: "Resumindo: o LibreChat se conecta a APIs de LLMs (OpenAI, Anthropic, Google, AWS Bedrock, Ollama) para oferecer um chat web completo, Artifacts e Code Interpreter; o Noyau roda CLIs locais de agentes de programação (Claude Code, Codex, Gemini CLI, OpenCode) no tmux usando as assinaturas que você já tem, com acesso ao terminal ao vivo, worktrees do git, gestão de várias contas e memória entre motores.",
      head: ["Recurso", "Noyau", "LibreChat"],
      rows: [
        [
          "Como a IA roda",
          "Roda CLIs locais de agentes no tmux (assinaturas ou chaves de API)",
          "Chama APIs de LLMs diretamente (chaves de API, Bedrock, Azure, Ollama); BYOM experimental na v0.8.9",
        ],
        [
          "Fluxo de terminal e Git",
          "Terminal xterm ao vivo a um clique, worktrees do git, diffs e PRs turno a turno",
          "Interface de chat web com Code Interpreter e Artifacts React/HTML",
        ],
        [
          "Colaboração entre agentes",
          "Barramento de mensagens entre agentes, mapa de trocas ao vivo, arquivos e tarefas compartilhados do projeto",
          "Criador de agentes com ferramentas MCP e busca em arquivos",
        ],
        [
          "Continuidade de cota e motor",
          "Troca automática entre contas do pool ao atingir a cota; leva a conversa de uma CLI para outra com a memória",
          "Troca manual de modelo/preset no chat",
        ],
        [
          "Multiusuário e autenticação",
          "Contas locais, passkeys (Face ID/Touch ID), papéis, sandbox Linux bwrap",
          "Autenticação multiusuário madura, OAuth2/OIDC/LDAP, presets",
        ],
        [
          "Gateway de modelos (/v1)",
          "Gateway OpenAI e Anthropic integrado para ferramentas externas",
          "Consome endpoints; não foi feito para ser um cockpit de CLIs",
        ],
        ["Licença", "AGPL-3.0 (licença comercial opcional)", "MIT"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Você quer usar suas assinaturas Claude Pro/Max ou ChatGPT/Codex CLI em vez de pagar por token na API pelos agentes de programação.",
        "Você precisa de agentes editando repositórios locais reais em worktrees do git, com inspeção direta no terminal.",
        "Você quer acompanhar e responder aos agentes de programação pelo celular, com notificações push.",
      ],
      otherWinsTitle: "Quando o LibreChat sai na frente",
      otherWins: [
        "Você quer um app web no estilo ChatGPT pronto para empresas, com SSO OIDC/SAML/LDAP e licença MIT.",
        "Sua equipe conversa principalmente com várias APIs na nuvem, cria Artifacts ou usa o Code Interpreter no navegador.",
        "Você não roda agentes de programação de CLI no tmux.",
      ],
      faq: [
        [
          "Posso usar o Noyau junto com o LibreChat?",
          "Sim. Você pode apontar o LibreChat para o gateway de modelos /v1 do Noyau e compartilhar modelos locais do Ollama ou vLLM com chaves e limites de requisições por usuário, enquanto usa o Noyau para supervisionar os agentes de programação de terminal.",
        ],
        [
          "Qual deles foi feito para controlar o Claude Code remotamente?",
          "O LibreChat foi feito para conversar com APIs de modelos. O Noyau foi criado especificamente para sessões do Claude Code, Codex e Gemini CLI rodando no tmux, com cartões de ferramentas estruturados, pedidos de aprovação e notificações no celular.",
        ],
      ],
      sources: [
        ["LibreChat no GitHub", "https://github.com/danny-avila/LibreChat"],
        ["Documentação do LibreChat", "https://www.librechat.ai/docs"],
        ["Recursos do Noyau", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau vs Paseo · Comparativo honesto",
      description: "Compare Noyau e Paseo: orquestração auto-hospedada de agentes de programação com IA, sandbox bwrap multiusuário, várias contas, memória entre motores e Apache-2.0 vs AGPL-3.0.",
      eyebrow: "Noyau vs Paseo",
      h1: "Noyau vs Paseo",
      lead: "Tanto o Noyau quanto o Paseo rodam CLIs de agentes de programação na sua própria máquina e permitem comandá-las pelo computador, pela web e pelo celular.",
      citable: "Resumindo: o Paseo (Apache-2.0) oferece worktrees do git em paralelo, orquestração de agentes, um registro público de plugins (paseo.sh/plugins) e um relay integrado com criptografia de ponta a ponta; o Noyau (AGPL-3.0) adiciona um servidor multiusuário com papéis, log de auditoria e sandbox Linux bwrap, troca configurável entre várias contas e vários motores, memória persistente entre motores, notas/tarefas/arquivos integrados e um gateway de modelos /v1 compatível com a OpenAI.",
      head: ["Recurso", "Noyau", "Paseo"],
      rows: [
        [
          "CLIs de agentes na sua máquina",
          "Sim (Claude Code, Codex, Gemini CLI, OpenCode, ACP, personalizados)",
          "Sim (Claude Code, Codex, Copilot, OpenCode, Pi, Antigravity, Muse Code)",
        ],
        [
          "Desktop, web e celular",
          "Web/PWA e desktop Electron hoje; apps para iOS e Android nas lojas em breve",
          "Sim (desktop, web, iOS e Android nativos, CLI)",
        ],
        ["Worktrees do git e comunicação entre agentes", "Sim", "Sim"],
        ["Servidor multiusuário e sandbox", "Sim: papéis, log de auditoria, sandbox Linux bwrap", "Não documentado"],
        ["Várias contas e troca de motor", "Sim: troca configurável entre contas e motores + janelas de 5h/7d", "Não documentado"],
        ["Memória compartilhada entre motores", "Sim: memória persistente por agente entre CLIs", "Não documentado"],
        [
          "Acesso remoto",
          "WireGuard, Tailscale, Cloudflare Tunnel, proxy reverso (Noyau Connect em breve)",
          "Relay integrado com criptografia de ponta a ponta (getpaseo/paseo-relay) ou direto/Tailscale",
        ],
        ["Plugins e gateway de modelos", "Plugins isolados em fase inicial + gateway /v1 OpenAI/Anthropic", "Registro público de plugins (paseo.sh/plugins)"],
        ["Licença", "AGPL-3.0 (licença comercial opcional)", "Apache-2.0"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Você compartilha um servidor com uma equipe ou com a família e precisa de permissões por usuário, log de auditoria e sandboxes Linux bwrap.",
        "Você quer gerenciar várias contas e ter uma só memória persistente compartilhada entre Claude Code, Codex e Gemini.",
        "Você quer notas do projeto, tarefas em Kanban, arquivos compartilhados e um gateway /v1 compatível com a OpenAI no mesmo servidor auto-hospedado.",
      ],
      otherWinsTitle: "Quando o Paseo sai na frente",
      otherWins: [
        "Você prefere uma licença Apache-2.0, com uma comunidade ativa no Discord/Reddit e um registro público de plugins (`paseo plugin add`).",
        "Você quer um relay integrado com criptografia de ponta a ponta disponível na hora, sem configurar WireGuard ou Tailscale.",
      ],
      faq: [
        [
          "O Noyau precisa de um relay na nuvem para o acesso remoto pelo celular?",
          "Não. Hoje você pode acessar o seu Noyau auto-hospedado pelo celular sem custo nenhum, usando WireGuard, Tailscale, um Cloudflare Tunnel ou o seu próprio proxy reverso HTTPS. Um Noyau Connect opcional também chega em breve.",
        ],
        [
          "Qual é a diferença entre Noyau e Paseo em isolamento multiusuário e plugins?",
          "O Noyau foca em servidores multiusuário com sandboxes Linux bwrap, logs de auditoria e continuidade entre várias contas e vários motores (com plugins isolados em fase inicial), enquanto o Paseo foca em orquestração com um único daemon sob Apache-2.0, com registro público de plugins e relay criptografado.",
        ],
      ],
      sources: [
        ["Paseo no GitHub", "https://github.com/getpaseo/paseo"],
        ["Licença do Paseo (Apache-2.0)", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Plugins do Paseo", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau vs Orca · Comparativo honesto",
      description: "Compare Noyau e Orca (stablyai/orca): espaço de agentes multiusuário e tranquilo, com memória entre motores, notas e sandbox vs IDE de worktrees denso com Linear/Slack.",
      eyebrow: "Noyau vs Orca",
      h1: "Noyau vs Orca",
      lead: "Tanto o Noyau quanto o Orca rodam as suas próprias CLIs de agentes de programação em worktrees do Git paralelas e permitem acompanhá-las pelo computador e pelo celular.",
      citable: "Resumindo: o Orca (stablyai/orca) é um IDE de worktrees denso, para usuários avançados, com anotações inline em diffs, inspeção no navegador com o Design Mode e integrações com Slack e Linear; o Noyau (AGPL-3.0) oferece uma central de comando mais tranquila e sem poluição visual, com memória persistente entre motores, notas no estilo Obsidian, tarefas em Kanban e arquivos compartilhados integrados, monitoramento ao vivo de máquinas e serviços, sandbox Linux bwrap multiusuário e um gateway /v1 compatível com a OpenAI.",
      head: ["Recurso", "Noyau", "Orca"],
      rows: [
        [
          "Interface e ergonomia",
          "Interface limpa centrada nas conversas (desktop e celular), complexidade progressiva",
          "IDE de worktrees denso, com vários painéis, feito para usuários muito avançados",
        ],
        [
          "CLIs de agentes na sua máquina",
          "Sim (Claude Code, Codex, Gemini CLI, OpenCode, Pi, Oh My Pi, ACP)",
          "Sim (Claude Code, Codex, OpenCode, Pi, Grok)",
        ],
        ["Mesma conversa entre motores", "Sim: a memória persistente por agente acompanha a conversa entre CLIs", "Não (sessões de agente separadas por worktree)"],
        [
          "Espaço de trabalho (notas, tarefas, arquivos)",
          "Notas Obsidian, Kanban com provas e arquivos compartilhados integrados",
          "Só código e diffs (quadros externos no Linear/GitHub)",
        ],
        ["Servidor multiusuário e sandbox", "Sim: papéis, passkeys/Face ID, log de auditoria, sandbox Linux bwrap", "Foco em um único usuário no desktop/SSH"],
        ["Mapa de máquinas e serviços", "Mapa systemd/Docker ao vivo, logs, reparo e modo de economia", "Não"],
        [
          "Revisão de diffs e prévia no navegador",
          "Diff, Git, rewind e prévia no navegador com várias viewports integrados",
          "Revisão de diffs com anotações e Design Mode no Chromium",
        ],
        ["Integrações", "PRs do GitHub, MCP, gateway /v1 OpenAI/Anthropic", "GitHub, Linear, companion para Slack, orca-mcp"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Você quer uma interface limpa e tranquila, que também dá para usar com conforto no celular, sem um IDE poluído com vários painéis.",
        "Você quer uma só memória de agente que acompanha uma conversa do Claude Code ao Codex, além da troca de conta por cota entre várias contas.",
        "Você quer notas, tarefas em Kanban, arquivos compartilhados, monitoramento ao vivo das máquinas e um servidor multiusuário com sandbox em uma única ferramenta auto-hospedada.",
      ],
      otherWinsTitle: "Quando o Orca sai na frente",
      otherWins: [
        "Você adora um cockpit denso no estilo IDE, com vários painéis, envio de um prompt para várias worktrees e fluxos profundos com Linear/Slack.",
        "Você depende muito de pacotes de anotações linha a linha nos diffs e da inspeção de elementos com o Design Mode do Chromium.",
      ],
      faq: [
        [
          "Qual é a diferença entre Noyau e Orca no dia a dia?",
          "O Orca reúne worktrees, diffs, inspeção no navegador e Linear/Slack em um IDE desktop denso. O Noyau mantém a interface tranquila e legível no computador e no celular, e adiciona memória compartilhada entre motores, notas/Kanban/arquivos, monitoramento de máquinas e sandbox Linux multiusuário.",
        ],
        [
          "O Noyau também isola agentes em worktrees do Git?",
          "Sim. O Noyau oferece branches e worktrees do Git por agente, diffs ao vivo e rewind, além de sandbox multiusuário no Linux.",
        ],
      ],
      sources: [
        ["Orca no GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau vs só o Claude Code (Remote Control) · Comparativo honesto",
      description: "Você precisa do Noyau se já usa o Claude Code? Compare o Claude Code com o Remote Control e o app Claude ao Noyau: motores, memória entre motores, caminho dos dados, contas e equipes.",
      eyebrow: "Noyau vs só o Claude Code",
      h1: "Noyau vs o Claude Code sozinho",
      lead: "O Noyau não substitui o Claude Code: ele o executa. A pergunta real é se o Claude Code com o Remote Control da própria Anthropic basta para você, ou se você quer um espaço de trabalho auto-hospedado em volta dele.",
      citable: "Resumindo: o Remote Control do Claude Code conecta uma sessão do Claude Code rodando na sua máquina ao claude.ai/code e ao app Claude para iOS/Android por meio da API da Anthropic (planos Pro, Max, Ultra, Team ou Enterprise; não funciona com chaves de API). O Noyau é um espaço de trabalho gratuito, de código aberto (AGPL-3.0) e auto-hospedado que roda o Claude Code ao lado do Codex, Gemini CLI, OpenCode e outras CLIs no tmux, mantém uma memória por agente entre motores, pode trocar de conta ao atingir os limites de cota e serve a interface a partir da sua própria máquina.",
      head: ["Recurso", "Noyau", "Só o Claude Code"],
      rows: [
        [
          "O que é",
          "Espaço de trabalho auto-hospedado que executa e supervisiona CLIs de agentes, incluindo o Claude Code",
          "Agente de programação oficial da Anthropic (terminal, IDE, app desktop, web)",
        ],
        [
          "Acesso pelo celular e pelo navegador",
          "App web/PWA servido pela sua máquina via rede local, Tailscale, WireGuard ou o seu proxy reverso; apps para iOS e Android nas lojas em breve",
          "Remote Control pelo claude.ai/code e pelo app Claude para iOS/Android",
        ],
        [
          "Por onde a conversa passa",
          "Entre os seus dispositivos e a sua máquina; os prompts vão apenas para o provedor de IA que você usa",
          "Roteada pela API da Anthropic; a transcrição fica armazenada nos servidores da Anthropic enquanto o Remote Control está conectado",
        ],
        [
          "Motores",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Grok Build, Copilot, Kiro, Pi, agentes ACP, comandos personalizados",
          "Modelos Claude",
        ],
        [
          "Memória entre motores",
          "Uma memória persistente por agente, relida quando ele troca de motor",
          "CLAUDE.md e memória automática, dentro do Claude Code",
        ],
        [
          "Várias contas",
          "Várias contas Claude por perfil; troca opcional para outra conta ou outro motor ao atingir o limite de 5 horas ou de 7 dias",
          "Um login por vez, trocado com /login",
        ],
        [
          "Equipe",
          "Servidor multiusuário: papéis, passkeys, SSO OIDC, log de auditoria, sandbox Linux bwrap por membro",
          "Planos Team e Enterprise gerenciados nas configurações de administração da Anthropic",
        ],
        [
          "Logins compatíveis",
          "Os mesmos que o Claude Code usa: assinatura do claude.ai, chave de API, Bedrock, gateway",
          "O Remote Control exige um plano do claude.ai; indisponível com chaves de API, Bedrock, um ANTHROPIC_BASE_URL personalizado ou Zero Data Retention",
        ],
        ["Licença", "AGPL-3.0, gratuito (licença comercial opcional)", "Proprietária, incluída nos planos Claude"],
      ],
      noyauWinsTitle: "Quando adicionar o Noyau",
      noyauWins: [
        "Você usa mais de um motor (Claude Code mais Codex, Gemini CLI ou OpenCode) e quer todos em um só lugar, com uma memória compartilhada.",
        "Você quer um acesso remoto que não dependa do relay de um fornecedor, inclusive com chaves de API, Bedrock ou um gateway, casos em que o Remote Control não está disponível.",
        "Você divide a máquina com uma equipe ou com a família e precisa de contas separadas, SSO, log de auditoria e sandboxes.",
      ],
      otherWinsTitle: "Quando só o Claude Code basta",
      otherWins: [
        "Você só usa o Claude Code e quer o caminho oficial pelo app Claude no celular, sem nenhum servidor para manter.",
        "Você quer os recursos integrados da Anthropic de ponta a ponta: sessões na nuvem, Claude Desktop, subagentes e fluxos sincronizados entre dispositivos.",
        "Você tem um plano Claude e não precisa de outros motores, de memória compartilhada nem de administração de equipe.",
      ],
      faq: [
        [
          "Ainda preciso do Claude Code se instalar o Noyau?",
          "Sim. O Noyau inicia a CLI oficial do Claude Code instalada na sua máquina, com o seu próprio login, e mostra cada sessão como uma conversa legível, com o terminal real a um clique.",
        ],
        [
          "Posso continuar usando o Remote Control do Claude Code com o Noyau?",
          "Sim. O Remote Control é um recurso do Claude Code e o Noyau não o desativa. Muita gente usa o Noyau para supervisionar todos os seus agentes, motores e contas em uma única interface auto-hospedada, e o app Claude para as sessões que inicia por conta própria.",
        ],
      ],
      sources: [
        ["Remote Control do Claude Code", "https://code.claude.com/docs/en/remote-control"],
        ["Visão geral do Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Claude Code na web", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["Por que o Noyau (EN)", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau vs Cursor Cloud Agents (Grok Build, antigos Background Agents) · Comparativo honesto",
      description: "Compare o Noyau com os Cursor Cloud Agents, agora Grok Build Cloud Agents e antes Background Agents: sua própria máquina vs VMs na nuvem do fornecedor, motores, assinaturas, acesso da equipe e custo.",
      eyebrow: "Noyau vs Cursor Cloud Agents",
      h1: "Noyau vs Cursor Cloud Agents",
      lead: "Os Background Agents do Cursor viraram Cloud Agents, hoje documentados sob o nome Grok Build. Eles rodam em VMs na nuvem gerenciadas pelo fornecedor. O Noyau roda os seus agentes em uma máquina que é sua.",
      citable: "Resumindo: os Cursor Cloud Agents (agora Grok Build Cloud Agents, antes Background Agents) clonam o seu repositório em VMs isoladas na nuvem, podem rodar muitos agentes em paralelo com o seu computador desligado, podem ser iniciados pelo app desktop, por cursor.com/agents, iOS, Slack, GitHub, Linear ou por uma API, e consomem o uso de um plano pago. O Noyau roda Claude Code, Codex, Gemini CLI, a Cursor CLI e outros agentes no seu próprio computador ou servidor, com as assinaturas que você já tem, uma memória por agente entre motores e uma interface auto-hospedada para computador e celular.",
      head: ["Recurso", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "Onde os agentes rodam",
          "No seu próprio computador ou servidor, em sessões tmux persistentes",
          "Em VMs isoladas na nuvem gerenciadas pelo fornecedor (máquinas auto-hospedadas disponíveis para a execução de ferramentas)",
        ],
        [
          "Acesso ao código",
          "Sua cópia de trabalho local e worktrees do git; nada para enviar",
          "Repositório clonado do GitHub, GitLab, Azure DevOps ou Bitbucket; alterações enviadas para um branch",
        ],
        [
          "Motores e modelos",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor CLI, Grok Build, Copilot, Kiro, Pi, agentes ACP",
          "Uma seleção de modelos escolhidos pelo fornecedor dentro do agente dele",
        ],
        [
          "Custo",
          "Gratuito e de código aberto; usa as assinaturas ou chaves de API que você já tem",
          "Uso do plano pela tarifa do modelo; exige Premium, Teams, Enterprise ou um plano pago legado",
        ],
        [
          "Onde você inicia e comanda os agentes",
          "App web/PWA e app desktop; celular via rede local, VPN ou túnel",
          "App desktop, cursor.com/agents, app iOS, PWA no Android, Slack, Teams, GitHub, Linear, Jira, API",
        ],
        ["Roda com o computador desligado", "Só se o Noyau rodar em uma máquina sempre ligada (servidor doméstico, VPS)", "Sim"],
        ["Memória entre motores", "Uma memória persistente por agente, relida após uma troca de motor", "Dentro do agente do fornecedor"],
        [
          "Equipe",
          "Contas auto-hospedadas, papéis, SSO OIDC, log de auditoria, sandbox Linux bwrap por membro",
          "Equipe no fornecedor, com agentes compartilhados, conta de serviço da equipe e verificação de acesso aos repositórios",
        ],
        ["Licença", "AGPL-3.0 (licença comercial opcional)", "Serviço hospedado proprietário"],
      ],
      noyauWinsTitle: "Quando escolher o Noyau",
      noyauWins: [
        "Você quer que o seu código, os seus segredos e os seus agentes fiquem na sua própria máquina ou servidor, e não em uma VM do fornecedor.",
        "Você já paga pelo Claude Code, Codex ou Gemini CLI e não quer uma segunda conta de uso a cada execução de agente.",
        "Você mistura motores e quer uma memória por agente, troca entre várias contas e um espaço de trabalho de equipe auto-hospedado.",
      ],
      otherWinsTitle: "Quando os Cursor Cloud Agents saem na frente",
      otherWins: [
        "Você quer muitos agentes em paralelo sem manter nenhuma máquina ligada, com ambientes gerenciados na nuvem, snapshots e controle remoto da área de trabalho.",
        "Sua equipe trabalha em comentários do Slack, Linear, Jira ou GitHub e quer iniciar agentes ali mesmo.",
        "Você quer capturas de tela, vídeos e logs anexados a pull requests prontos para merge, sem configurar nada.",
      ],
      faq: [
        [
          "Os Background Agents e os Cloud Agents do Cursor são a mesma coisa?",
          "Sim. Os Background Agents foram renomeados para Cloud Agents, e a documentação agora os apresenta sob o nome Grok Build. Eles rodam em VMs isoladas na nuvem, e não no seu notebook.",
        ],
        [
          "Existe uma alternativa auto-hospedada aos background agents do Cursor?",
          "O Noyau é uma delas: ele mantém os agentes rodando no tmux no seu próprio computador ou servidor, permite iniciá-los e acompanhá-los pelo computador ou pelo celular e funciona com Claude Code, Codex, Gemini CLI, OpenCode e a Cursor CLI. A contrapartida é que a máquina que roda o Noyau precisa ficar ligada.",
        ],
      ],
      sources: [
        ["Documentação dos Cloud Agents", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["Por que o Noyau (EN)", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI (2026) · Noyau",
      description: "Compare cinco CLIs de agentes de programação lado a lado: Claude Code, Codex, OpenCode, GitHub Copilot CLI e Kiro CLI. Licença, modelos, várias contas, cotas em tempo real, troca nos limites e passagem de memória no Noyau.",
      eyebrow: "CLIs de agentes de programação comparadas",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "Você não precisa escolher só um. O Noyau roda os cinco na sua própria máquina, cada um na sua sessão tmux, mas eles não têm o mesmo nível de integração. Veja o que cada um ganha.",
      citable: "Resumindo: o Noyau roda Claude Code, Codex, OpenCode, GitHub Copilot CLI, Kiro CLI e cerca de vinte outras CLIs de agentes no tmux, na sua própria máquina. Claude Code e Codex têm a integração mais profunda: várias contas, cotas de 5 horas e semanais em tempo real, troca automática para outra conta ao atingir o limite e passagem do histórico quando o agente muda para outro motor. OpenCode, Copilot CLI e Kiro CLI rodam com seletor de modelo e retomada da última sessão na pasta; o Noyau mostra um selo do plano para eles, mas não lê as suas cotas.",
      head: ["No Noyau", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["Fabricante e licença", "Anthropic, proprietária", "OpenAI, Apache-2.0", "Código aberto, MIT", "GitHub, proprietária", "AWS, proprietária"],
        [
          "Como o Noyau o executa",
          "Integração nativa",
          "Integração nativa",
          "CLI do catálogo no tmux",
          "CLI do catálogo no tmux",
          "CLI do catálogo no tmux",
        ],
        ["Instalação pelo navegador", "Um clique (admin)", "Um clique (admin)", "Sim (npm)", "Sim (npm)", "Sim (script de instalação; manual no Windows)"],
        ["Seletor de modelo", "Sim, lido da CLI instalada", "Sim, a partir do cache de modelos da CLI", "Sim", "Sim, lista fixa", "Sim"],
        ["Retomada", "Mesma conversa", "Mesma conversa", "Última sessão na pasta", "Última sessão na pasta", "Última sessão na pasta"],
        ["Várias contas por perfil", "Sim, além de roteadores de API", "Sim", "Sim", "Um login", "Um login"],
        ["Cotas em tempo real", "Janelas de 5 horas e de 7 dias", "Janelas de limite de uso", "Só o selo do plano", "Só o selo do plano", "Só o selo do plano"],
        [
          "Troca ao atingir o limite",
          "Para outra conta Claude, ou para Codex ou Antigravity (opcional)",
          "Para outra conta Codex, ou para Claude ou Antigravity (opcional)",
          "Não",
          "Não",
          "Não",
        ],
        ["Passagem do histórico para outro motor", "Sim", "Sim", "Não", "Não", "Não"],
      ],
      noyauWinsTitle: "Escolha Claude Code ou Codex quando",
      noyauWins: [
        "Você roda tarefas longas e quer que o Noyau as mantenha em andamento em outra conta ou outro motor quando um limite de 5 horas ou semanal for atingido.",
        "Você quer mover um agente entre motores e que o novo motor releia o histórico dele.",
        "Você quer as cotas de todas as contas em uma única tela.",
      ],
      otherWinsTitle: "Escolha OpenCode, Copilot CLI ou Kiro CLI quando",
      otherWins: [
        "Você quer um agente de código aberto com o provedor de modelos que preferir (OpenCode).",
        "Sua equipe já paga pelo GitHub Copilot ou usa AWS e Kiro.",
        "Você só precisa do agente em uma sessão persistente que dá para acessar pelo celular, com retomada e seletor de modelo.",
      ],
      faq: [
        [
          "Posso rodar Claude Code, Codex e OpenCode ao mesmo tempo no Noyau?",
          "Sim. Cada agente é uma sessão tmux própria na sua máquina, então você pode rodar vários motores lado a lado no mesmo projeto, cada um na sua própria worktree do Git, se quiser.",
        ],
        [
          "E outros agentes, ou agentes ACP?",
          "O Noyau também lista Gemini CLI, Antigravity, Cursor CLI, Grok Build, Pi, Amp, Goose, Aider, Qwen Code e outros, e tem uma entrada genérica para qualquer agente Agent Client Protocol (ACP): você digita o comando dele e o Noyau o mostra como uma conversa.",
        ],
      ],
      sources: [
        ["Visão geral do Claude Code", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["Documentação do OpenCode", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "Casos de uso · Noyau",
    description: "Fluxos reais com o Noyau: controle o Claude Code e o Codex pelo celular, mova um agente entre motores com a memória dele e hospede um servidor de equipe com sandbox.",
    eyebrow: "Casos de uso",
    h1: "O que as pessoas criam e rodam com o Noyau.",
    lead: "Configurações práticas, de desenvolvedores solo em movimento a pequenas equipes dividindo uma máquina Linux.",
    citable: "O Noyau cobre as configurações mais comuns: comandar Claude Code, Codex e Gemini CLI pelo celular; mover uma tarefa longa de programação entre motores com uma só memória compartilhada; hospedar um espaço de trabalho multiusuário de programação com IA, com sandbox Linux bwrap e um gateway de modelos /v1; acessar os agentes via Tailscale sem nenhuma porta aberta; manter um agente trabalhando ao atingir um limite de 5 horas ou semanal; e login da equipe via SSO OpenID Connect (Authentik, Keycloak, Entra ID). Os guias também respondem a tarefas do dia a dia: receber uma notificação quando o Claude Code ou o Codex termina, rodar vários agentes em paralelo no mesmo repositório, mantê-los rodando depois que o terminal ou o SSH fecha, revisar o que um agente alterou, agendar um agente, passar uma chave de API para ele sem colá-la no chat, compartilhar modelos locais do Ollama com a equipe por uma API compatível com a OpenAI e usar uma assinatura do Claude ou do ChatGPT em uma interface web.",
    cards: [
      {
        key: "phone",
        title: "Controle o Claude Code e o Codex pelo celular",
        summary: "Pareie por QR code, desbloqueie com Face ID ou digital, responda a pedidos de aprovação e receba notificações push de qualquer lugar.",
      },
      {
        key: "quota",
        title: "A memória acompanha o agente entre motores",
        summary: "Mova uma tarefa entre Claude Code, Codex ou Antigravity e o próximo motor relê a memória dela.",
      },
      {
        key: "team",
        title: "Hospede um servidor de agentes de IA com sandbox para a sua equipe",
        summary: "Um servidor Linux com sandboxes bwrap isoladas por membro, logs de auditoria, arquivos de projeto compartilhados e um gateway /v1 para o Ollama.",
      },
      {
        key: "tailscale",
        title: "Claude Code no celular via Tailscale",
        summary: "Nenhuma porta aberta, um certificado HTTPS de verdade e um QR code que já aponta para o seu endereço .ts.net.",
      },
      {
        key: "sso",
        title: "Login da equipe com Authentik ou Keycloak",
        summary: "SSO OpenID Connect com PKCE, criação de contas controlada e permissões por membro.",
      },
      {
        key: "limits",
        title: "Mantenha um agente trabalhando no limite de 5 horas ou semanal",
        summary: "O Noyau move o agente para outra das suas contas, ou para outro motor se você permitir, e retoma a tarefa.",
      },
      {
        key: "notify",
        title: "Seja avisado quando o seu agente de programação terminar ou precisar de você",
        summary: "Uma notificação push no celular ou no computador quando um agente termina, faz uma pergunta ou precisa de aprovação, e silêncio enquanto os jobs em segundo plano dele rodam.",
      },
      {
        key: "parallel",
        title: "Rode vários agentes de programação em paralelo no mesmo repositório",
        summary: "Uma worktree do git e um branch por agente, todas as conversas lado a lado e o diff de cada turno.",
      },
      {
        key: "persistent",
        title: "Mantenha o Claude Code rodando depois de fechar o terminal",
        summary: "Cada agente vive na sua própria sessão tmux: fechar a aba, o app ou o SSH não o interrompe.",
      },
      {
        key: "review",
        title: "Revise o que um agente de IA alterou antes de chegar à main",
        summary: "Diff por turno, das alterações não commitadas ou por branch, chamadas de ferramentas com códigos de saída e, depois, um rascunho de commit e de pull request.",
      },
      {
        key: "schedule",
        title: "Agende um agente de programação com IA para trabalhar sozinho",
        summary: "Prompts recorrentes, gatilhos por webhook e missões executadas em ciclos, com modos de aprovação e notificações.",
      },
      {
        key: "secrets",
        title: "Passe uma chave de API para um agente sem colá-la no chat",
        summary: "A chave vai para um arquivo privado 0600 na sua máquina; o agente recebe apenas o caminho dele.",
      },
      {
        key: "gateway",
        title: "Compartilhe seus modelos locais com a equipe por uma única API",
        summary: "Um endpoint /v1 compatível com a OpenAI na frente do Ollama ou do vLLM, com chave, modelos e limites por pessoa.",
      },
      {
        key: "subscription",
        title: "Use o seu plano do Claude ou do ChatGPT em uma interface web",
        summary: "Claude Code e Codex logados com o seu plano, em uma interface web, desktop e mobile com cotas em tempo real.",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Como receber uma notificação quando o Claude Code ou o Codex termina ou pede aprovação · Noyau",
      description: "Receba uma notificação push no celular ou no computador quando o Claude Code, o Codex ou o Gemini CLI termina, espera uma resposta ou pede aprovação, sem ficar de olho no terminal.",
      eyebrow: "Guia · Notificações",
      h1: "Seja avisado quando o seu agente de programação terminar ou precisar de você.",
      lead: "Pare de olhar o terminal a cada poucos minutos: deixe o agente avisar quando terminar, travar em uma pergunta ou estiver esperando aprovação.",
      citable: "Para receber uma notificação quando o Claude Code, o Codex ou o Gemini CLI termina ou precisa de aprovação, rode o agente dentro do Noyau (gratuito, de código aberto, auto-hospedado). O Noyau lê os hooks e a tela de cada agente e envia uma notificação push para o seu celular, para o app desktop ou para o navegador quando o agente espera uma resposta, pede aprovação, termina o turno ou quando uma cota é renovada. Ele fica em silêncio enquanto os comandos em segundo plano ou os subagentes do agente ainda estão rodando, e você escolhe quais alertas recebe para cada motor.",
      stepsTitle: "Configure em três passos",
      steps: [
        [
          "Inicie os seus agentes no Noyau",
          "Um único comando instala o Noyau como serviço em segundo plano; inicie o Claude Code, o Codex ou o Gemini CLI a partir dele, cada um na sua própria sessão tmux na sua máquina.",
        ],
        [
          "Ative as notificações",
          "Permita as notificações no app web, no app desktop (macOS, Windows, Linux) ou no celular, depois de pareá-lo com `noyau qr`.",
        ],
        [
          "Responda pela notificação",
          "Toque nela para abrir a conversa do agente: responda à pergunta, aprove ou recuse a ação, ou leia a resposta final.",
        ],
      ],
      faq: [
        [
          "Como saber quando o Claude Code terminou sem ficar olhando o terminal?",
          "Rode-o no Noyau. Os hooks do Claude Code informam o fim de cada turno e cada pedido de aprovação; o Noyau os configura para você e os transforma em notificações push em todos os dispositivos pareados, com um link de volta para a conversa.",
        ],
        [
          "Vou receber uma notificação a cada poucos minutos durante jobs longos em segundo plano?",
          "Não. O Noyau espera cerca de 20 segundos depois do fim de um turno e fica em silêncio enquanto os comandos em segundo plano ou os subagentes do agente ainda estão rodando, então um job longo termina com um único alerta de \"concluído\".",
        ],
      ],
      links: [
        ["feature-phone", "App para celular"],
        ["mobile", "App mobile e PWA"],
        ["download", "Instalar o Noyau"],
      ],
    },
    parallel: {
      title: "Como rodar vários agentes Claude Code ou Codex em paralelo no mesmo repo · Noyau",
      description: "Rode vários agentes de programação com IA ao mesmo tempo no mesmo projeto sem que um sobrescreva o outro: uma worktree do git e um branch por agente, diffs por turno e agentes que se coordenam.",
      eyebrow: "Guia · Agentes em paralelo",
      h1: "Rode vários agentes de programação em paralelo no mesmo repositório.",
      lead: "Dois agentes editando o mesmo checkout sobrescrevem os arquivos um do outro. Dê a cada um a sua própria worktree e o seu próprio branch, e acompanhe todos em uma única tela.",
      citable: "Para rodar vários agentes Claude Code, Codex ou Gemini CLI em paralelo no mesmo repositório sem conflitos, inicie-os no Noyau com a opção \"Cada novo agente trabalha na sua própria worktree do git\" ativada: cada agente passa a trabalhar em um branch dedicado, em uma pasta separada, enquanto o Noyau mostra todas as conversas lado a lado, o diff de cada turno e quais agentes ainda estão trabalhando. Você faz o merge de cada branch quando estiver pronto, e uma equipe de agentes pode dividir uma missão e trocar mensagens entre si.",
      stepsTitle: "Como fazer",
      steps: [
        [
          "Ative as worktrees no projeto",
          "Nas configurações do projeto, ative \"Cada novo agente trabalha na sua própria worktree do git\" (ou defina isso no noyau.json do projeto).",
        ],
        [
          "Inicie um agente por tarefa",
          "Cada agente recebe o seu próprio branch e a sua própria pasta; escolha Claude Code, Codex, Gemini CLI ou outro motor para cada um.",
        ],
        [
          "Revise e faça o merge de cada branch",
          "O painel Git mostra o diff de cada agente por turno ou por branch e prepara o rascunho do commit, do push e do pull request.",
        ],
      ],
      faq: [
        [
          "Dois agentes de programação com IA podem trabalhar no mesmo repositório git ao mesmo tempo?",
          "Sim, se cada um trabalhar na sua própria worktree do git. O Noyau cria uma por agente, em um branch dedicado, para que as edições fiquem separadas até você fazer o merge.",
        ],
        [
          "Os agentes podem se coordenar em vez de trabalhar às cegas?",
          "Sim. \"Lançar uma equipe\" inicia vários agentes em uma missão: eles dividem o trabalho e trocam mensagens, e cada um mantém a sua própria conversa, que você pode acompanhar.",
        ],
      ],
      links: [
        ["feature-agents", "Agentes e Git"],
        ["feature-collaboration", "Equipes de agentes"],
        ["doc-noyau-json", "Worktrees no noyau.json"],
      ],
    },
    persistent: {
      title: "Como manter o Claude Code rodando depois de fechar o terminal ou o SSH · Noyau",
      description: "Mantenha o Claude Code, o Codex e o Gemini CLI rodando quando você fecha o terminal ou a aba do navegador, ou quando a conexão SSH cai: sessões tmux persistentes que você reabre de qualquer dispositivo.",
      eyebrow: "Guia · Agentes persistentes",
      h1: "Mantenha o Claude Code rodando depois de fechar o terminal.",
      lead: "Um terminal fechado, uma aba fechada ou uma conexão SSH que caiu não deveriam matar uma tarefa de duas horas.",
      citable: "Para manter o Claude Code, o Codex ou o Gemini CLI rodando depois de fechar o terminal ou perder uma conexão SSH, rode-os pelo Noyau: cada agente vive na sua própria sessão tmux, gerenciada por um serviço em segundo plano, então ele continua trabalhando quando você fecha a aba, o app ou a conexão, e sobrevive a reinícios e atualizações do Noyau. Depois, você reabre a mesma conversa pelo navegador, pelo app desktop ou pelo celular. Para trabalhos que precisam continuar durante a noite, instale o Noyau em uma máquina que fica ligada, como um desktop, um servidor doméstico ou uma VPS.",
      stepsTitle: "Como funciona",
      steps: [
        [
          "Instale o Noyau na máquina que faz o trabalho",
          "Ele roda como serviço em segundo plano (systemd no Linux, um LaunchAgent no macOS, WSL2 no Windows) e volta a iniciar junto com a máquina.",
        ],
        ["Inicie o agente pelo Noyau", "Cada agente roda na sua própria sessão tmux; fechar o navegador ou o app desktop não o interrompe."],
        ["Volte de qualquer lugar", "Abra a conversa em outro computador ou no celular; as mensagens que você envia enquanto ele trabalha esperam a vez delas."],
      ],
      faq: [
        [
          "Por que o Claude Code para quando a minha sessão SSH cai?",
          "Porque ele roda como processo filho daquele shell. O tmux ou o screen o mantêm vivo, mas você precisa se reconectar manualmente a um terminal cru. O Noyau roda cada agente no tmux para você e o mostra como uma conversa legível em qualquer dispositivo.",
        ],
        [
          "O agente continua rodando se o Noyau reiniciar ou for atualizado?",
          "Sim. As sessões dos agentes vivem no tmux, fora do processo do servidor do Noyau, e o Noyau se reconecta a elas depois de um reinício ou de uma atualização.",
        ],
      ],
      links: [
        ["feature-collaboration", "Agentes em segundo plano"],
        ["doc-remote-access", "Acesso remoto"],
        ["download", "Instalar o Noyau"],
      ],
    },
    review: {
      title: "Como revisar o que um agente de programação com IA alterou antes do merge · Noyau",
      description: "Veja exatamente o que o Claude Code ou o Codex alterou: diff por turno, alterações não commitadas ou o branch inteiro, chamadas de ferramentas com códigos de saída e um rascunho de commit e de pull request para conferir.",
      eyebrow: "Guia · Revisão de código",
      h1: "Revise o que um agente de IA alterou antes de chegar à main.",
      lead: "Um agente pode mexer em dezenas de arquivos em um único turno. Leia as alterações turno a turno, no branch dele, antes de qualquer merge.",
      citable: "Para revisar as alterações feitas por um agente de programação com IA, como o Claude Code ou o Codex, rode-o no Noyau: cada conversa tem um painel Git que mostra o diff de cada turno, as alterações não commitadas e o branch inteiro, e prepara o rascunho da mensagem de commit, do push e do pull request para você conferir. As chamadas de ferramentas aparecem como cartões com o código de saída e a saída. Com uma worktree do git por agente, o trabalho dele fica no seu próprio branch até você fazer o merge.",
      stepsTitle: "Um fluxo de revisão em três passos",
      steps: [
        ["Deixe o agente trabalhar no seu próprio branch", "Ative uma worktree por agente no projeto para que as alterações dele fiquem em um branch dedicado."],
        ["Leia o diff por turno", "Abra o painel Git para ver o que cada turno alterou, o trabalho não commitado ou o branch inteiro em relação à base."],
        ["Faça o commit, o push e abra o pull request", "O Noyau prepara o rascunho da mensagem de commit e do pull request; você edita e confirma."],
      ],
      faq: [
        [
          "Como vejo quais arquivos o Claude Code modificou?",
          "No Noyau, as chamadas de ferramentas de cada turno são agrupadas em cartões, e o painel Git lista os arquivos alterados com o diff daquele turno, do trabalho não commitado ou do branch inteiro.",
        ],
        [
          "Posso desfazer um turno de que não gostei?",
          "Edite a mensagem que o iniciou e o agente recomeça a conversa logo antes dela. As alterações nos arquivos não são revertidas automaticamente: descarte-as pelo Git, o que é simples quando o agente trabalha no seu próprio branch.",
        ],
      ],
      links: [
        ["feature-agents", "Agentes e Git"],
        ["doc-using", "Usando o Noyau"],
        ["download", "Instalar o Noyau"],
      ],
    },
    schedule: {
      title: "Como agendar um agente de programação com IA para rodar toda noite · Noyau",
      description: "Rode o Claude Code, o Codex ou outro agente de programação em um horário agendado ou a partir de um webhook, ou dê a ele uma missão que avança em ciclos, com modos de aprovação e notificações.",
      eyebrow: "Guia · Automações",
      h1: "Agende um agente de programação com IA para trabalhar sozinho.",
      lead: "Atualização de dependências toda noite, uma auditoria semanal, uma correção depois de cada build que falha: deixe um agente cuidar disso em uma conversa que você lê na manhã seguinte.",
      citable: "Para rodar o Claude Code, o Codex ou outro agente de programação em horários agendados, use as automações do Noyau: agende um prompt recorrente para um agente, dispare um prompt a partir de um webhook ou dê a um agente uma missão em que ele trabalha em ciclos até entregar. Os modos de aprovação definem o que ele pode fazer sem perguntar, e você recebe uma notificação quando ele precisa de você ou termina. Os agentes rodam na sua própria máquina, então ela precisa estar ligada no horário.",
      stepsTitle: "Como configurar",
      steps: [
        ["Escolha o projeto e o motor", "Defina onde o agente trabalha e se ele roda com Claude Code, Codex ou outro motor."],
        [
          "Agende um prompt ou defina uma missão",
          "Crie um prompt recorrente (toda noite, toda segunda-feira…), um gatilho por webhook ou uma missão com um objetivo que o agente persegue em ciclos.",
        ],
        [
          "Escolha o que ele pode fazer sozinho",
          "Escolha um dos quatro modos de aprovação; o agente pede permissão antes de qualquer coisa fora dele, e você responde pela notificação.",
        ],
      ],
      faq: [
        [
          "O Claude Code pode rodar em um agendamento cron?",
          "O Claude Code não tem agendador próprio. Um job cron rodando `claude -p` funciona, mas só deixa logs para trás. O Noyau agenda o prompt em uma conversa de agente de verdade, que você pode ler e continuar, com aprovações e notificações.",
        ],
        [
          "O meu computador precisa ficar ligado?",
          "Sim. Os agentes rodam na sua máquina, então agende-os em uma que esteja ligada no horário, como um desktop, um servidor doméstico ou uma VPS.",
        ],
      ],
      links: [
        ["feature-agents", "Missões e automações"],
        ["feature-phone", "Notificações"],
        ["doc-api", "Webhooks e API"],
      ],
    },
    secrets: {
      title: "Como passar uma chave de API para um agente de programação sem colá-la no chat · Noyau",
      description: "Quando o Claude Code ou o Codex pedir uma chave de API ou um token, salve-a em um arquivo privado na sua máquina em vez de na conversa, para que ela fique fora do histórico do chat.",
      eyebrow: "Guia · Segredos",
      h1: "Passe uma chave de API para um agente sem colá-la no chat.",
      lead: "Uma chave colada em um prompt fica no histórico da conversa, nos arquivos de transcrição e às vezes até em commits.",
      citable: "Quando um agente de programação rodando no Noyau pede uma chave de API ou um token, o Noyau mostra um cartão \"Segredo solicitado\" em vez de deixar você colá-la na conversa. O valor é gravado em um arquivo privado na sua máquina que só o seu usuário pode ler (permissões 0600), e o agente recebe apenas o caminho do arquivo, com a instrução de nunca exibi-lo, então a chave fica fora do histórico do chat. Arquivos de chaves antigos são removidos depois de 24 horas, e um pedido que você recusa continua dispensado.",
      stepsTitle: "O que acontece",
      steps: [
        ["O agente pede uma chave", "O Noyau reconhece o pedido na resposta do agente e mostra um cartão com \"Salvar com segurança\" e \"Recusar\"."],
        ["Você digita a chave no cartão", "Ela vai direto para um arquivo privado 0600 no servidor, nunca para a caixa de mensagem nem para a conversa."],
        ["O agente a lê do arquivo", "Ele recebe o caminho do arquivo e usa a chave nos seus comandos sem imprimi-la."],
      ],
      faq: [
        [
          "É seguro colar uma chave de API no Claude Code ou no Codex?",
          "Funciona, mas a chave passa a ficar no histórico da conversa e nos arquivos de transcrição. O cartão de segredo do Noyau a guarda em um arquivo privado e passa ao agente apenas o caminho.",
        ],
        [
          "E se eu não quiser passar a chave?",
          "Toque em Recusar: o cartão desaparece e não volta, mesmo depois de trocar para a visão de terminal ou recarregar a página.",
        ],
      ],
      links: [
        ["feature-security", "Segurança"],
        ["feature-agents", "Agentes"],
        ["download", "Instalar o Noyau"],
      ],
    },
    gateway: {
      title: "Como compartilhar modelos locais do Ollama com a equipe por uma API compatível com a OpenAI · Noyau",
      description: "Dê a colegas e ferramentas acesso aos seus modelos do Ollama, vLLM, LiteLLM ou LM Studio por um único endpoint /v1 compatível com a OpenAI, com chave pessoal, regras de modelos e limites por pessoa.",
      eyebrow: "Guia · Gateway de modelos",
      h1: "Compartilhe seus modelos locais com a equipe por uma única API.",
      lead: "Abrir a porta do Ollama para a rede dá tudo a todo mundo, sem chaves e sem limites.",
      citable: "Para que colegas e ferramentas usem os seus modelos do Ollama, vLLM, LiteLLM ou LM Studio sem expô-los diretamente, coloque o gateway de modelos do Noyau na frente: ele serve endpoints `/v1` compatíveis com a OpenAI e `/v1/messages` da Anthropic, dá a cada pessoa a sua própria chave `ny_` e aplica regras de modelos por papel, além de limites de requisições e de tokens. Ferramentas como OpenCode, Continue, Cline, Aider ou os seus próprios scripts passam então a usar o endereço do Noyau com essa chave.",
      stepsTitle: "Como configurar",
      steps: [
        [
          "Conecte os seus servidores de modelos",
          "Em Administração, use o Ollama gerenciado pelo Noyau ou adicione um endpoint vLLM, LiteLLM ou LM Studio que você já tenha.",
        ],
        ["Crie uma chave por pessoa ou ferramenta", "Cada chave `ny_` pertence a um membro, com os modelos que ele pode usar e os seus limites de requisições e de tokens."],
        [
          "Aponte as suas ferramentas para o Noyau",
          "Use o endereço do Noyau seguido de `/v1` como base URL da OpenAI (ou `/v1/messages` para clientes da Anthropic) com a chave `ny_`.",
        ],
      ],
      faq: [
        [
          "Como dou à minha equipe acesso ao Ollama sem abrir a porta 11434?",
          "Mantenha o Ollama no localhost e deixe o gateway do Noyau responder no lugar dele: os membros se autenticam com chaves `ny_` pessoais via HTTPS, e você pode revogar uma chave ou restringir os modelos dela a qualquer momento.",
        ],
        [
          "Quais ferramentas podem usar o gateway do Noyau?",
          "Qualquer uma que aceite uma base URL compatível com a OpenAI e uma chave de API, como OpenCode, Continue, Cline, Aider ou os SDKs oficiais da OpenAI, além de clientes da Anthropic Messages em `/v1/messages`.",
        ],
      ],
      links: [
        ["feature-gateway", "Gateway de modelos"],
        ["doc-gateway", "Documentação do gateway"],
        ["usecase-team", "Servidor de equipe"],
      ],
    },
    subscription: {
      title: "Como usar o seu plano Claude Pro/Max ou ChatGPT em uma interface web · Noyau",
      description: "Use a assinatura do Claude ou do ChatGPT que você já paga, por meio do Claude Code e do Codex, em uma interface web, desktop ou no celular, em vez de chaves de API cobradas por token.",
      eyebrow: "Guia · Assinaturas",
      h1: "Use o seu plano do Claude ou do ChatGPT em uma interface web.",
      lead: "A maioria das interfaces web de IA auto-hospedadas precisa de chaves de API cobradas por token. Os planos de programação funcionam pelas ferramentas de linha de comando oficiais.",
      citable: "Os planos Claude Pro e Max funcionam no Claude Code, e os planos do ChatGPT funcionam no Codex, pelo login oficial de cada fornecedor, e não por uma chave de API. O Noyau roda essas CLIs oficiais na sua máquina e dá a elas uma interface web, desktop e mobile, para você continuar usando o plano que já paga, com acompanhamento em tempo real das cotas de 5 horas e semanais e várias contas por motor, se você tiver. Confira os termos do seu provedor para o seu plano.",
      stepsTitle: "Como configurar",
      steps: [
        ["Instale o Noyau", "Um único comando no Linux, macOS ou Windows (WSL2); o Noyau pode instalar o Claude Code, o Codex e outros motores para você."],
        [
          "Faça login com o seu plano",
          "Abra o login oficial do motor pelo Noyau (a sua conta Claude para o Claude Code, a sua conta ChatGPT para o Codex); não é preciso chave de API.",
        ],
        ["Trabalhe de qualquer tela", "Inicie agentes pelo navegador, pelo app desktop ou pelo celular; o Noyau mostra a cota restante de cada conta."],
      ],
      faq: [
        [
          "Posso usar a minha assinatura Claude Max em uma interface web em vez de pagar por créditos de API?",
          "Interfaces de chat como o Open WebUI ou o LibreChat chamam APIs de modelos, cobradas por token. O Noyau controla a CLI oficial do Claude Code logada com o seu plano Claude e a mostra em uma interface web; as requisições continuam passando pelo próprio Claude Code.",
        ],
        [
          "O Noyau vê ou armazena o meu login?",
          "Cada motor faz login pelo seu fluxo oficial e guarda as credenciais na sua máquina. O Noyau roda nessa mesma máquina, sem conta na nuvem e sem telemetria.",
        ],
      ],
      links: [
        ["feature-accounts", "Contas e cotas"],
        ["usecase-limits", "Continuar ao atingir um limite"],
        ["download", "Instalar o Noyau"],
      ],
    },
    phone: {
      title: "Controle o Claude Code, o Codex e o Gemini CLI pelo celular · Noyau",
      description: "Como acompanhar, aprovar e comandar o Claude Code, o Codex e o Gemini CLI pelo iPhone ou Android com o Noyau, pareamento por QR code, passkeys e WireGuard ou Tailscale.",
      eyebrow: "Caso de uso · Controle pelo celular",
      h1: "Controle o Claude Code e o Codex pelo celular.",
      lead: "Mantenha os agentes rodando no tmux na sua estação de trabalho ou no servidor de casa e responda a eles de qualquer lugar, sem brigar com SSH no teclado do celular.",
      citable: "Para controlar o Claude Code, o Codex ou o Gemini CLI pelo celular, instale o Noyau na sua máquina Linux, macOS ou Windows (WSL2), escaneie o QR code exibido por `noyau qr`, adicione o app web à tela inicial (ou use os futuros apps para iOS/Android) e conecte-se remotamente via WireGuard, Tailscale ou um Cloudflare Tunnel.",
      stepsTitle: "Como funciona em três passos",
      steps: [
        [
          "Rode o Noyau na sua máquina",
          "Um único comando instala o Noyau como serviço em segundo plano e inicia as suas CLIs de agentes dentro de sessões tmux persistentes.",
        ],
        [
          "Pareie o celular com um QR code",
          "Rode `noyau qr`, abra o link no Safari ou no Chrome, adicione-o à tela inicial e desbloqueie com Face ID ou digital via passkeys.",
        ],
        [
          "Aprove, responda e troque de onde estiver",
          "Receba notificações push quando um agente precisar de uma resposta ou atingir uma cota, responda aos cartões de aprovação com um toque e inspecione diffs do git de qualquer lugar.",
        ],
      ],
      faq: [
        [
          "Qual interface me permite controlar o Claude Code e o Codex pelo celular?",
          "O Noyau oferece um app web pensado primeiro para o celular (PWA), que já pode ser instalado hoje e se conecta diretamente à sua própria máquina; os apps para iOS e Android nas lojas chegam em breve. Ao contrário de terminais SSH crus, o Noyau formata chamadas de ferramentas, diffs do git e cartões de aprovação com um toque para telas sensíveis ao toque.",
        ],
        [
          "Preciso abrir portas no roteador de casa?",
          "Não. O guia de configuração do Noyau cobre WireGuard, Tailscale e Cloudflare Tunnels, para você acessar os seus agentes com segurança sem abrir portas públicas.",
        ],
      ],
      links: [
        ["mobile", "Guia do app mobile e PWA"],
        ["download", "Instalar o Noyau"],
        ["doc-remote-access", "Documentação de acesso remoto"],
      ],
    },
    quota: {
      title: "Memória que acompanha o agente entre motores de programação com IA · Noyau",
      description: "Mova um agente entre Claude Code, Codex e Antigravity sem explicar tudo de novo: a memória dele fica no Noyau e é relida pelo próximo motor.",
      eyebrow: "Caso de uso · Memória compartilhada",
      h1: "A memória acompanha o agente entre motores.",
      lead: "Troque de motor no meio de uma tarefa sem perder as decisões, as restrições e os próximos passos.",
      citable: "Cada agente do Noyau mantém uma memória persistente no Noyau, fora de qualquer CLI específica: decisões, restrições, estado atual e próximos passos. Quando o agente muda de motor entre Claude Code, Codex e Antigravity, o próximo motor relê essa memória antes de continuar — enquanto mais de 25 outros motores de CLI rodam lado a lado no mesmo espaço de trabalho.",
      stepsTitle: "Como funciona a memória compartilhada",
      steps: [
        [
          "Uma memória por agente",
          "Cada agente guarda notas duradouras (decisões, restrições, estado atual, próximos passos) no Noyau, fora do Git, com histórico.",
        ],
        ["Troque de motor pelo menu do agente", "Escolha outro motor para a mesma identidade de agente; a conversa mostra a troca."],
        [
          "O próximo motor relê a memória",
          "O Codex, o Claude Code ou o Antigravity lê primeiro a memória compartilhada e continua de onde o motor anterior parou.",
        ],
      ],
      faq: [
        [
          "Como mantenho o contexto quando movo um agente do Claude Code para o Codex?",
          "No Noyau, a memória duradoura e a conversa do agente ficam no Noyau, e não dentro de um único processo de CLI. Quando você troca de motor, o Noyau pede ao novo motor que releia essa memória antes de continuar.",
        ],
        [
          "O Noyau também pode usar várias contas do mesmo motor?",
          "Sim, como opção. Você pode conectar várias contas por motor e escolher, por perfil, se um agente passa para outra quando um limite é atingido; confira antes os termos do seu provedor.",
        ],
      ],
      links: [
        ["feature-accounts", "Recurso de memória compartilhada"],
        ["doc-agent-memory", "Documentação da memória dos agentes"],
        ["doc-agent-identities", "Documentação das identidades de agentes"],
      ],
    },
    team: {
      title: "Servidor auto-hospedado de agentes de programação com IA para equipes, com sandbox Linux · Noyau",
      description: "Rode um único servidor Noyau auto-hospedado para a sua equipe ou família: permissões por membro, sandboxes Linux bwrap, log de auditoria, notas/tarefas compartilhadas e um gateway /v1 para o Ollama.",
      eyebrow: "Caso de uso · Equipe auto-hospedada",
      h1: "Um servidor de agentes auto-hospedado para toda a sua equipe.",
      lead: "Compartilhe capacidade de processamento, modelos locais, briefings de projeto e entregáveis em uma única máquina Linux, mantendo isolados as credenciais e os espaços de trabalho de cada membro.",
      citable: "O Noyau transforma um servidor Linux em um espaço de trabalho multiusuário de programação com IA, em que cada membro tem o seu próprio login, permissões granulares e agentes em sandbox bwrap, isolados das chaves SSH do host e de outros projetos, com um log de auditoria imutável e um gateway de modelos /v1 compatível com a OpenAI.",
      stepsTitle: "O que uma equipe ganha em um único servidor",
      steps: [
        [
          "Sandbox Linux bwrap por membro",
          "Os agentes e terminais dos membros rodam sem root dentro do bubblewrap (bwrap), enxergando apenas o próprio diretório de trabalho e a própria pasta pessoal.",
        ],
        [
          "Permissões granulares e log de auditoria",
          "Novos membros começam sem nenhuma permissão sensível; os administradores concedem uma a uma as permissões de agente, terminal, acesso total ou comunicação entre agentes, e revisam cada ação das contas no log de auditoria.",
        ],
        [
          "Gateway de modelos /v1 compartilhado",
          "Sirva Ollama, vLLM, LiteLLM ou LM Studio por trás de /v1/chat/completions e /v1/messages, com chaves ny_ por usuário, listas de modelos permitidos e tetos diários de tokens.",
        ],
      ],
      faq: [
        [
          "Como o Noyau isola os agentes dos membros da equipe em um servidor Linux compartilhado?",
          "No Linux com user namespaces, o Noyau roda os agentes e terminais dos membros dentro do bubblewrap (bwrap), com diretório pessoal e pasta de trabalho isolados, impedindo o acesso às chaves SSH do host, aos dados do servidor Noyau ou a projetos sem relação.",
        ],
        [
          "Ferramentas externas como Continue, Cline ou Aider podem usar o gateway de modelos do Noyau?",
          "Sim. O Noyau expõe endpoints /v1 compatíveis com a OpenAI e /v1/messages da Anthropic, com chaves ny_ por usuário e regras de requisições/tokens.",
        ],
      ],
      links: [
        ["feature-team", "Recurso de equipe e sandbox"],
        ["feature-gateway", "Gateway de modelos e API"],
        ["doc-securite-multi-utilisateurs", "Documentação de segurança multiusuário"],
      ],
    },
    tailscale: {
      title: "Claude Code no iPhone ou Android via Tailscale · Noyau",
      description: "Passo a passo: acesse o Claude Code, o Codex e os seus outros agentes pelo celular via Tailscale, sem porta aberta e com um certificado HTTPS de verdade, usando o Noyau.",
      eyebrow: "Guia · Tailscale",
      h1: "Claude Code no celular via Tailscale.",
      lead: "Mantenha os seus agentes no seu computador e acesse-os de qualquer lugar pela sua tailnet, sem abrir nenhuma porta no roteador.",
      citable: "Para usar o Claude Code em um iPhone ou Android via Tailscale: instale o Noyau na máquina que roda o Claude Code, rode `sudo tailscale up`, ative os certificados HTTPS no console do Tailscale, rode `sudo tailscale serve --bg https+insecure://127.0.0.1:4243` e escaneie `noyau qr` com um celular conectado à mesma tailnet. O Noyau detecta o endereço https://<machine>.<tailnet>.ts.net e o coloca no QR code.",
      stepsTitle: "Configure em três passos",
      steps: [
        [
          "Instale o Noyau e o Tailscale na máquina",
          "Instale o Noyau com um único comando, depois o Tailscale, e rode `sudo tailscale up`. Instale o app do Tailscale no celular e entre na mesma tailnet.",
        ],
        [
          "Sirva o Noyau com um certificado de verdade",
          "No console do Tailscale, ative DNS > HTTPS Certificates e rode `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`. O Tailscale repassa o tráfego via TLS para o Noyau, então os cookies seguros e os WebSockets continuam funcionando.",
        ],
        [
          "Pareie o celular com `noyau qr`",
          "Rode `noyau qr` e escaneie: o código aponta para o seu endereço .ts.net. Adicione o app web à tela inicial e desbloqueie com Face ID ou digital.",
        ],
      ],
      faq: [
        [
          "Preciso abrir uma porta no roteador para usar o Tailscale?",
          "Não. O Tailscale conecta os seus dispositivos sem redirecionamento de portas, e o Noyau só fica acessível para os dispositivos da sua tailnet.",
        ],
        [
          "Posso usar o Tailscale sem `tailscale serve`?",
          "Sim. Abra https://100.x.y.z:4243 (o endereço da máquina na tailnet) e aceite o certificado local do Noyau uma vez, ou instale /noyau-ca.cer no celular. O `tailscale serve` só poupa você desse passo, com um certificado de verdade.",
        ],
      ],
      links: [
        ["doc-remote-access", "Documentação de acesso remoto"],
        ["mobile", "App mobile e PWA"],
        ["usecase-phone", "Controle os agentes pelo celular"],
      ],
    },
    sso: {
      title: "Login único (SSO) no seu servidor de agentes de IA com Authentik ou Keycloak (OIDC) · Noyau",
      description: "Permita que a sua equipe entre em um Noyau auto-hospedado com Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID ou qualquer provedor OpenID Connect, com PKCE e criação de contas controlada.",
      eyebrow: "Guia · SSO OIDC",
      h1: "Login da equipe com Authentik, Keycloak ou qualquer provedor OIDC.",
      lead: "A sua equipe entra no servidor de agentes com o provedor de identidade que você já usa, e você decide quem recebe uma conta.",
      citable: "O Noyau oferece login único (SSO) padrão OpenID Connect 1.0 (Authorization Code com PKCE S256, tokens verificados com as chaves JWKS do provedor). Um administrador informa a Issuer URL, o client ID e o client secret opcional em Administração, registra https://<your-noyau>/api/auth/oidc/callback no provedor e escolhe como tratar novos usuários: apenas contas existentes, contas pendentes de aprovação do administrador ou membros ativos com padrões seguros, opcionalmente limitados a domínios de e-mail.",
      stepsTitle: "Configure em três passos",
      steps: [
        [
          "Crie um cliente no seu provedor de identidade",
          "No Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID ou GitLab, crie um cliente OpenID Connect com a URI de redirecionamento https://<your-noyau>/api/auth/oidc/callback.",
        ],
        [
          "Configure o SSO em Administração no Noyau",
          "Informe a Issuer URL, o client ID e o client secret (opcional para um cliente PKCE público), clique em Testar descoberta para carregar as chaves de assinatura e ative o SSO: a tela de login passa a mostrar um botão “Continuar com …”.",
        ],
        [
          "Escolha quem recebe uma conta",
          "Associe apenas contas existentes pelo e-mail, crie contas pendentes de aprovação do administrador ou crie membros ativos com padrões seguros, opcionalmente limitados aos seus domínios de e-mail. Os membros mantêm as permissões por membro, o log de auditoria e a sandbox Linux do Noyau.",
        ],
      ],
      faq: [
        [
          "Quais provedores de identidade funcionam com o SSO do Noyau?",
          "Qualquer provedor OpenID Connect 1.0 que publique um documento de descoberta (discovery), como Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID ou GitLab.",
        ],
        [
          "O SSO dá aos novos usuários acesso imediato aos agentes?",
          "Não. Por padrão, só contas existentes podem entrar. As contas criadas pelo SSO começam com padrões seguros, e os administradores concedem uma a uma as permissões de agente, terminal ou acesso total.",
        ],
      ],
      links: [
        ["feature-team", "Recurso de equipe e sandbox"],
        ["doc-securite-multi-utilisateurs", "Documentação de segurança multiusuário"],
        ["usecase-team", "Servidor de equipe auto-hospedado"],
      ],
    },
    limits: {
      title: "Mantenha o Claude Code e o Codex rodando ao atingir o limite de 5 horas ou semanal · Noyau",
      description: "Quando o Claude Code ou o Codex atinge o limite de uso de 5 horas ou semanal, o Noyau pode mover o agente para outra das suas contas, ou para outro motor, e retomar a tarefa interrompida. Como funciona e como configurar.",
      eyebrow: "Guia · Limites de uso",
      h1: "Mantenha um agente trabalhando quando ele atinge um limite de uso.",
      lead: "Uma tarefa longa não deveria parar às 3 da manhã porque uma janela de 5 horas acabou. O Noyau acompanha as cotas e passa o agente para uma conta ou um motor que ainda tenha margem.",
      citable: "O Noyau lê as cotas de 5 horas e de 7 dias de cada conta Claude e os limites de uso de cada conta Codex. Quando a cota de um agente ocioso chega a zero, ou a CLI mostra a tela de limite, o Noyau reinicia a mesma conversa em outra das suas contas que tenha uma cota renovada e positiva, e depois envia ao agente uma mensagem para retomar a tarefa interrompida. Ele nunca troca durante um turno ativo e nunca escolhe uma conta cuja cota é desconhecida. Um modo opcional também recorre a outro motor (Claude Code, Codex ou Antigravity), com passagem do histórico.",
      stepsTitle: "Configure em três passos",
      steps: [
        [
          "Adicione as suas contas",
          "Em Configurações > Contas e motores, adicione uma conta Claude ou Codex: o Noyau abre o login oficial (`claude auth login` ou `codex login --device-auth`) e mostra o link e o código. Você nunca digita uma senha no Noyau.",
        ],
        [
          "Escolha o que acontece no limite",
          "Escolha Desativado, Outra conta (o padrão) ou Outra conta ou motor. O recurso a outro motor espera 3 minutos depois do limite e só age quando nenhuma conta do mesmo motor está disponível.",
        ],
        [
          "Deixe rodar",
          "Quando um agente atinge o limite, a conversa mostra um marcador, você recebe uma notificação e o agente retoma na nova conta. Você também pode desativar a troca para um único agente Claude.",
        ],
      ],
      faq: [
        [
          "O Noyau troca de conta antes de o limite ser atingido?",
          "Não. Ele troca quando a cota está em zero ou quando a CLI mostra a tela de limite, nunca no meio de um turno e nunca enquanto houver uma pergunta, um subagente ou uma passagem pendente.",
        ],
        [
          "A Anthropic ou a OpenAI permitem trocar entre várias contas?",
          "Confira os termos do seu provedor para o seu plano. O Noyau mostra esse aviso quando você ativa a troca. Recorrer a outro motor usa outra assinatura que você tem, e você pode manter a troca totalmente desativada.",
        ],
      ],
      links: [
        ["feature-accounts", "Recurso de contas e memória"],
        ["usecase-quota", "A memória acompanha o agente entre motores"],
        ["compare-coding-agents", "CLIs de agentes de programação comparadas"],
      ],
    },
  },
};
