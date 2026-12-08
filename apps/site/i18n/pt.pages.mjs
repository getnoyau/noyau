// SPDX-License-Identifier: AGPL-3.0-only
// Brazilian Portuguese copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "Plugins",
    title: "Plugins · Noyau",
    description: "Estenda o Noyau com plugins assinados da comunidade: catálogo verificado com Ed25519, commits Git fixados, permissões explícitas e um SDK TypeScript/JS aberto.",
    eyebrow: "Ecossistema de plugins",
    h1: "Estenda o Noyau com plugins assinados da comunidade.",
    lead: "Adicione painéis personalizados, abas de projeto, ferramentas para agentes, hooks de fluxo e integrações externas — verificados com assinaturas Ed25519 e permissões explícitas antes de qualquer instalação.",
    ctaPrimary: "Criar um plugin",
    ctaSecondary: "Ver o registro no GitHub",
    trustTitle: "Pensado com segurança em primeiro lugar",
    trust: [
      ["Índice assinado com Ed25519", "O Noyau verifica o index.json.sig com a chave pública embutida antes de oferecer qualquer plugin."],
      ["Commits fixos e imutáveis", "Cada versão aponta para um hash de commit de 40 caracteres — nunca para uma branch que muda."],
      ["Permissões explícitas", "Notas, arquivos, hosts de rede e ferramentas são declarados no noyau-plugin.json e exibidos antes da instalação."],
      ["Só código-fonte, auditável", "Nada de binários opacos ou blobs minificados: cada arquivo é código-fonte legível, verificado na CI."],
    ],
    catalogTitle: "O que os plugins podem adicionar",
    catalogLead: "Instale em Administração › Plugins › Instalar › Catálogo Noyau, ou direto de qualquer repositório Git.",
    buildTitle: "Publique um plugin em 3 passos",
    buildLead: "Comece pelo exemplo oficial, valide localmente e abra um pull request para o catálogo assinado.",
    steps: [
      [
        "Estruture e valide",
        "Comece por examples/plugins/hello, declare as permissões no noyau-plugin.json e rode npx noyau-plugin validate.",
      ],
      ["Teste ao vivo no Noyau", "Instale o seu repositório Git direto em Administração › Plugins › Instalar › Git para testar na sua própria máquina."],
      [
        "Publique no catálogo assinado",
        "Abra um PR em getnoyau/noyau-plugins com o hash de commit fixo de 40 caracteres. A CI verifica e assina o índice automaticamente.",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "Contato · Noyau",
    description: "Fale com a equipe do Noyau sobre licenciamento Enterprise, implantação de SSO OIDC, contratos de suporte, opções white-label ou a lista de espera do Noyau Connect.",
    eyebrow: "Contato",
    h1: "Fale com a equipe do Noyau.",
    lead: "Licenciamento Enterprise, SSO OIDC e implantações de equipe com sandbox, suporte com SLA ou a lista de espera do Noyau Connect — respondemos diretamente.",
    whyTitle: "Por que as equipes escolhem o Noyau Enterprise",
    why: [
      ["SSO OIDC padrão e Passkeys", "Conecte ao Authentik, Keycloak, Okta, Microsoft Entra ID ou Google Workspace sem complicação."],
      ["Sandbox Linux bwrap e log de auditoria", "Isole os agentes de cada membro nos seus próprios servidores Linux, com logs de auditoria de administração imutáveis."],
      [
        "Zero dependência de nuvem, zero custo extra por usuário",
        "Auto-hospedado na sua infraestrutura, com os seus próprios modelos Claude, Codex, Gemini ou Ollama locais.",
      ],
      ["Licença comercial e suporte com SLA", "Remova as obrigações de rede da AGPL, adicione sua própria marca (white-label) e tenha suporte direto da engenharia."],
    ],
    form: {
      topic: "Assunto",
      topics: [
        ["enterprise", "Enterprise (licenciamento, SSO, suporte, white-label)"],
        ["waitlist", "Lista de espera do Noyau Connect"],
        ["support", "Dúvida técnica / implantação"],
        ["other", "Outro assunto"],
      ],
      name: "Nome completo",
      email: "E-mail corporativo",
      company: "Empresa / Organização",
      teamSize: "Tamanho da equipe",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "Como podemos ajudar?",
      placeholder: "Conte sobre a sua equipe, o seu provedor de identidade (Okta, Entra, Keycloak…) ou os seus objetivos de implantação.",
      submit: "Enviar mensagem",
      sending: "Enviando…",
      success: "Mensagem recebida. Vamos responder no seu e-mail em breve.",
    },
  },
};
