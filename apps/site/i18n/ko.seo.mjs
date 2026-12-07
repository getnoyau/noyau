// SPDX-License-Identifier: AGPL-3.0-only
// Korean SEO/GEO copy of getnoyau.com, translated from the en block of seo-pages.mjs.
export default {
  navCompare: "비교",
  navUsecases: "활용 사례",
  sourcesTitle: "확인된 출처 (2026년 11월)",
  faqTitle: "자주 묻는 질문",
  homeCitable: "Noyau는 AI 코딩 에이전트를 위한 무료 오픈소스(AGPL-3.0) 셀프호스팅 커맨드 센터입니다. Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, ACP 에이전트를 내 컴퓨터의 tmux에서 실행하고, 각 에이전트에 엔진이 바뀌어도 이어지는 하나의 영구 메모리를 부여하며, 데스크톱이나 휴대폰에서 모든 에이전트를 지켜보고 지시할 수 있게 해 줍니다.",
  compareHub: {
    title: "Noyau vs Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code, Cursor Cloud Agents 비교",
    description: "Noyau를 Open WebUI, T3 Code, Timon, LibreChat, Paseo, Orca, Claude Code, Cursor Cloud Agents와 사실 확인을 거쳐 객관적으로 비교합니다. 아키텍처, 에이전트 CLI, 엔진 간 메모리, 멀티유저 OIDC SSO, 샌드박스, 라이선스까지 살펴봅니다.",
    eyebrow: "비교",
    h1: "Noyau와 대안 도구 비교.",
    lead: "셀프호스팅 도구마다 해결하는 문제가 다릅니다. 아래 비교는 2026년 11월 기준 각 프로젝트의 공개 문서를 바탕으로 하며, 직접 확인할 수 있습니다.",
    citable: "API/Ollama 기반 웹 채팅이 목적이라면 Open WebUI나 LibreChat을 선택하세요. 코딩에 집중한 앱이 필요하다면 T3 Code나 Paseo가, 개발자 한 명을 위한 에이전트 워크스테이션이 필요하다면 Timon이 맞습니다. 서로 대화하고, 예약된 미션을 수행하며, 엔진이 바뀌어도 하나의 메모리를 유지하는 영구 tmux 에이전트, 팀원마다 분리된 Linux 샌드박스, 그리고 공유 셀프호스팅 워크스페이스(노트, Kanban 작업, 공유 파일, /v1 게이트웨이)가 필요하다면 Noyau를 선택하세요.",
    cardsTitle: "상세 비교",
    cards: [
      {
        key: "open-webui",
        title: "Noyau vs Open WebUI",
        summary: "에이전트 CLI 콕핏 vs Open Terminal을 갖춘 성숙한 셀프호스팅 모델 채팅 플랫폼.",
      },
      {
        key: "t3-code",
        title: "Noyau vs T3 Code",
        summary: "엔진 간 메모리와 bwrap 샌드박스를 갖춘 멀티유저 서버 vs MIT 라이선스의 코딩 특화 앱.",
      },
      {
        key: "timon",
        title: "Noyau vs Timon",
        summary: "무료 멀티유저, SSO, 구성원별 샌드박스 vs 팀용 Pro 플랜이 있는 완성도 높은 단일 사용자 워크스테이션.",
      },
      {
        key: "librechat",
        title: "Noyau vs LibreChat",
        summary: "tmux 기반 터미널 코딩 에이전트 오케스트레이션 vs API 중심의 멀티 프로바이더 채팅 인터페이스.",
      },
      {
        key: "paseo",
        title: "Noyau vs Paseo",
        summary: "멀티유저 샌드박스와 엔진 간 메모리 vs 암호화 릴레이와 플러그인 레지스트리.",
      },
      {
        key: "orca",
        title: "Noyau vs Orca",
        summary: "엔진 간 메모리와 멀티유저 서버를 갖춘 차분한 워크스페이스 vs 밀도 높은 worktree IDE.",
      },
      {
        key: "claude-code",
        title: "Noyau vs Claude Code 단독 사용",
        summary: "셀프호스팅 멀티 엔진 워크스페이스 vs Anthropic의 Remote Control과 Claude 앱을 쓰는 Claude Code.",
      },
      {
        key: "cursor-cloud-agents",
        title: "Noyau vs Cursor Cloud Agents",
        summary: "내 구독으로 내 컴퓨터에서 실행하는 에이전트 vs 사용량 과금되는 벤더 클라우드 VM(현재 Grok Build).",
      },
      {
        key: "coding-agents",
        title: "Claude Code vs Codex vs OpenCode vs Copilot vs Kiro",
        summary: "Noyau 안에서 각 코딩 에이전트 CLI가 지원받는 기능: 계정, 실시간 할당량, 한도 도달 시 전환, 메모리 인계, 세션 재개.",
      },
    ],
    faq: [
      [
        "코딩 에이전트 CLI용 Open WebUI 오픈소스 대안이 있나요?",
        "Noyau는 모델 채팅 API가 아니라 코딩 에이전트 CLI(Claude Code, Codex, Gemini CLI, OpenCode)를 위해 만들어진 AGPL-3.0 오픈소스 커맨드 센터입니다. 일반적인 모델 채팅과 RAG는 여전히 Open WebUI가 더 강하고, Noyau는 tmux 에이전트 세션, 공유 메모리, git worktree, 모바일에서의 제어에 집중합니다.",
      ],
      [
        "Noyau가 Claude Code, Codex, Gemini CLI를 대체하나요?",
        "아니요. Noyau는 이미 컴퓨터에 설치된 공식 CLI를 기존 구독이나 API 키로 실행하고 관리하며, 각 tmux 세션을 실시간 터미널 접근이 가능한 읽기 쉬운 스레드로 보여 줍니다.",
      ],
      [
        "에이전트 CLI를 실행하는 Noyau에 왜 모델 게이트웨이가 들어 있나요?",
        "Noyau의 /v1 게이트웨이를 사용하면 다른 로컬 도구(OpenCode, Continue, Cline, Aider 또는 스크립트)가 요청 수와 토큰 한도가 걸린 사용자별 ny_ 키로 Ollama, vLLM, LiteLLM, LM Studio 모델을 함께 쓸 수 있습니다.",
      ],
    ],
  },
  comparisons: {
    "open-webui": {
      title: "Noyau vs Open WebUI · 객관적 비교",
      description: "Noyau와 Open WebUI를 확인 가능한 사실로 비교합니다. 에이전트 CLI vs 모델 채팅, Open Terminal, 멀티유저 샌드박스, 할당량 풀링, 모델 게이트웨이, 라이선스.",
      eyebrow: "Noyau vs Open WebUI",
      h1: "Noyau vs Open WebUI",
      lead: "Open WebUI는 Ollama와 OpenAI 호환 모델을 위한 대표적인 셀프호스팅 웹 채팅입니다. Noyau는 터미널 코딩 에이전트 CLI를 위해 만들어진 셀프호스팅 커맨드 센터입니다.",
      citable: "요약하면, Open WebUI는 로컬 및 클라우드 모델 API와의 채팅, RAG, 커뮤니티 Tools/Functions에 강합니다. Noyau는 터미널 코딩 에이전트(Claude Code, Codex, Gemini CLI, OpenCode)를 tmux에서 실행하는 데 강하며, 할당량 도달 시 자동 계정 전환, 엔진 간 공유 메모리, git worktree, 멤버별 무료 Linux bwrap 샌드박스를 제공합니다.",
      head: ["기능", "Noyau", "Open WebUI"],
      rows: [
        ["주요 목적", "tmux에서 실행되는 AI 코딩 에이전트 CLI용 커맨드 센터", "RAG, Tools, Open Terminal을 갖춘 셀프호스팅 AI 채팅 플랫폼"],
        [
          "지원 코딩 CLI",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, ACP, 사용자 지정 명령",
          "Open Terminal을 통한 Codex, Claude Code, Pi, ACP 에이전트",
        ],
        ["할당량 계정 풀링", "할당량 한도에 도달하면 다른 계정이나 엔진으로 자동 전환", "문서화되지 않음"],
        ["엔진 간 메모리", "에이전트별 영구 메모리를 Noyau에 저장하고 전환 후 다시 읽어 들임", "채팅 스레드 안에서 모델 전환"],
        [
          "멀티유저 및 샌드박스",
          "역할, 감사 로그, 멤버별 Linux bwrap 샌드박스 기본 포함(AGPL-3.0)",
          "RBAC 역할, 단일 컨테이너 멀티유저 Open Terminal(무료), 사용자별 개별 컨테이너(Terminals)는 Enterprise 라이선스 필요",
        ],
        [
          "Git 및 워크스페이스",
          "에이전트별 git worktree, diff, PR 초안 작성, 노트, 작업, 실시간 서비스 맵",
          "채팅, 지식 베이스, 워크스페이스 프롬프트, Tools 중심",
        ],
        [
          "모델 게이트웨이(/v1)",
          "있음(OpenAI 및 Anthropic 형식, 사용자별 ny_ 키와 한도)",
          "있음(Ollama 및 OpenAI 호환 프록시/파이프라인)",
        ],
        ["라이선스", "AGPL-3.0(상용 라이선스 선택 가능)", "Open WebUI License(브랜딩 조항이 있는 BSD-3)"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "이미 Claude Code, Codex, Gemini CLI 구독료를 내고 있고, 데스크톱이나 휴대폰에서 이들을 제어하고 싶을 때.",
        "한 계정이 5시간 또는 7일 할당량 한도에 걸려도 에이전트가 계속 작업하기를 원할 때.",
        "Enterprise 라이선스 없이 팀원마다 격리된 Linux bwrap 샌드박스가 필요할 때.",
      ],
      otherWinsTitle: "Open WebUI가 더 나은 경우",
      otherWins: [
        "문서 RAG와 이미지 생성을 갖춘, Ollama나 API 모델용 풍부한 ChatGPT 스타일 인터페이스가 주된 목적일 때.",
        "커뮤니티 Tools, Functions, Pipelines로 이루어진 크고 성숙한 생태계가 필요할 때.",
        "AGPL-3.0보다 허용적인 BSD-3 계열 라이선스(브랜딩 조항 적용)를 선호할 때.",
      ],
      faq: [
        [
          "로컬 Ollama 모델용으로 Open WebUI 대신 Noyau를 써도 되나요?",
          "코딩 에이전트와, Noyau의 /v1 게이트웨이 및 OpenCode를 통한 로컬 API 사용이라면 가능합니다. 다만 일상적인 모델 채팅을 위한 범용 채팅, RAG, 프롬프트 라이브러리 UI는 Open WebUI가 더 풍부합니다.",
        ],
        [
          "Open WebUI의 Open Terminal과 Noyau는 어떻게 다른가요?",
          "Open Terminal은 Open WebUI 안에 에이전트 CLI를 추가합니다(단일 컨테이너 워크스페이스는 무료이고, Terminals를 통한 사용자별 개별 컨테이너는 Enterprise 라이선스가 필요합니다). Noyau는 에이전트 CLI를 핵심 단위로 삼아 tmux 영속성, 구조화된 대화 카드, 멀티 계정·멀티 엔진 전환, 엔진 간 공유 메모리, AGPL-3.0 bwrap 샌드박스를 제공합니다.",
        ],
      ],
      sources: [
        ["Open WebUI GitHub", "https://github.com/open-webui/open-webui"],
        ["Open WebUI License", "https://github.com/open-webui/open-webui/blob/main/LICENSE"],
        ["Open Terminal Agents", "https://docs.openwebui.com/features/open-terminal/agents"],
        ["Terminals 멀티유저", "https://docs.openwebui.com/features/open-terminal/advanced/multi-user"],
        ["Noyau를 선택하는 이유", "/docs/why-noyau/"],
      ],
    },
    "t3-code": {
      title: "Noyau vs T3 Code · 객관적 비교",
      description: "Noyau와 T3 Code 비교: MIT vs AGPL-3.0, 엔진 간 메모리를 활용한 엔진 인계, 멀티유저 bwrap 샌드박스, 노트/작업, 모바일 앱.",
      eyebrow: "Noyau vs T3 Code",
      h1: "Noyau vs T3 Code",
      lead: "Noyau와 T3 Code는 모두 AI 코딩 에이전트를 하나의 워크스페이스로 모아 줍니다. T3 Code는 빠르고 간결한 코딩 경험에 집중합니다. Noyau는 영구 메모리, 프로젝트 지식, 인프라 모니터링, 멀티유저 관리로 에이전트 워크스페이스를 확장합니다. 작업 방식에 맞는 도구를 선택하세요.",
      citable: "요약하면, T3 Code(MIT)는 Git worktree, diff, 엔진 간 위임, T3 Connect 원격 접속을 갖춘 빠르고 간결한 코딩 앱입니다. Noyau(AGPL-3.0)는 영구 tmux 에이전트, 예약 미션, 에이전트 간 메시징, 엔진 간 공유 메모리, 멀티유저 Linux 샌드박스, 노트와 작업, /v1 모델 게이트웨이를 더한 셀프호스팅 에이전트 워크스페이스입니다.",
      head: ["기능", "Noyau", "T3 Code"],
      rows: [
        [
          "아키텍처",
          "셀프호스팅 서버(영구 tmux 세션, systemd 또는 Docker)와 웹 앱/PWA, Electron 데스크톱 앱. iPhone 및 Android 스토어 앱 심사 대기 중",
          "로컬 또는 원격 서버에 연결하는 데스크톱 앱(macOS, Windows, Linux), 웹 앱, 출시된 iOS/Android 앱",
        ],
        [
          "에이전트 CLI",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, ACP 에이전트, 사용자 지정 명령",
          "Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, 모든 ACP 에이전트",
        ],
        [
          "에이전트 오케스트레이션",
          "할당량에 맞춰 속도를 조절하는 야간 실행이 가능한 플랜, 예약 미션과 cron, 에이전트 간 메시징, 두 번째 모델의 리뷰, 추적 보드",
          "엔진 간 위임이 가능한 코딩 스레드. 예약 작업. Labs의 워크플로(재시작 후 재개, 일정, 웹훅, 승인)",
        ],
        [
          "엔진 인계 및 메모리",
          "에이전트별 영구 메모리를 Noyau에 두고 엔진 전환 후 다시 읽어 들임",
          "프로바이더 간 예산이 정해진 이식 가능한 기록 인계",
        ],
        ["엔진별 여러 계정", "엔진별 여러 계정, 실시간 할당량, 한도 도달 시 자동 전환", "업무용 계정과 개인 계정. 자동 전환은 의도적으로 제공하지 않음"],
        ["내장 브라우저", "직접 제어하고 주석을 달고 녹화할 수 있는 미션별 브라우저", "스레드 옆 미리보기 브라우저(주석 및 녹화 지원)"],
        [
          "멀티유저 및 샌드박스",
          "멀티유저 계정, 역할, 패스키, 감사 로그. Linux에서는 bwrap + Landlock 샌드박스",
          "머신별 관리 정책과 게스트 링크",
        ],
        [
          "워크스페이스 및 운영",
          "노트(Obsidian/Notion 가져오기), Kanban 작업, 공유 파일, 실시간 머신 및 서비스 맵",
          "코딩 세션, Git worktree, diff에 집중",
        ],
        ["AI 및 음성 제어", "Ctrl+K AI 명령 바와 음성 받아쓰기", "음성 입력"],
        [
          "모델 게이트웨이 및 로컬 모델",
          "사용자별 ny_ 키와 일일 한도를 갖춘 OpenAI 및 Anthropic /v1 게이트웨이. Ollama 및 로컬 모델",
          "로컬 모델 없음. 외부 에이전트를 위한 MCP 접근",
        ],
        ["사용 데이터", "텔레메트리 없음", "기본 사용 이벤트 수집이 기본으로 켜져 있으며 DO_NOT_TRACK=1로 끌 수 있음"],
        ["라이선스", "AGPL-3.0(상용 라이선스 선택 가능)", "MIT"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "에이전트가 내 컴퓨터에서 계속 실행되고, 서로 협업하며, 예약 미션을 수행하고, 엔진이 바뀌어도 메모리를 유지하기를 원할 때.",
        "Linux 샌드박스, 감사 로그, 노트, Kanban 작업, 공유 파일, /v1 게이트웨이를 갖춘 팀용 셀프호스팅 워크스페이스 하나가 필요할 때.",
        "엔진 간에 공유되는 하나의 메모리로 데스크톱이나 휴대폰에서 에이전트를 제어하고 싶을 때.",
        "이미 T3 Code나 Timon을 쓰고 있을 때: Noyau가 기존 설정을 가져옵니다(가져오기 가이드 참고).",
      ],
      otherWinsTitle: "T3 Code가 더 나은 경우",
      otherWins: [
        "허용적인 MIT 라이선스와 코딩 전용 인터페이스를 선호할 때.",
        "바로 설치할 수 있는 데스크톱 바이너리와 출시된 iOS/Android 스토어 앱으로 T3 Connect 원격 접속(호스트 3대까지 무료)을 쓰고 싶을 때.",
        "추가 워크스페이스 모듈 없이 빠르고 간결한 코딩 경험을 원할 때.",
      ],
      faq: [
        [
          "Noyau는 여러 계정과 엔진을 어떻게 관리하나요?",
          "엔진(예: Claude 또는 Codex)마다 여러 계정을 연결할 수 있고, 에이전트가 다음 계정으로 넘어갈지, 공유 메모리를 다시 읽으면서 다른 엔진으로 옮겨 갈지를 프로필별로 정할 수 있습니다.",
        ],
        [
          "Noyau도 T3 Code처럼 git worktree와 에이전트 위임을 지원하나요?",
          "네. Noyau의 각 에이전트는 자체 브랜치의 격리된 git worktree에서 작업할 수 있으며, 에이전트끼리 메시지를 주고받고, 포크하고, 작업을 위임할 수 있습니다.",
        ],
        ["T3 Code에서 Noyau로 옮겨 올 수 있나요?", "네. Noyau는 T3 Code나 Timon 설정을 가져옵니다. 무엇을 옮겨 오는지는 가져오기 가이드에 정리되어 있습니다."],
      ],
      sources: [
        ["T3 Code GitHub", "https://github.com/pingdotgg/t3code"],
        ["T3 Code FAQ", "https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md"],
        ["T3 Code Claude 프로바이더 문서", "https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md"],
        ["T3 Code 원격 접속", "https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md"],
        ["T3 Code 제품 사용 데이터", "https://github.com/pingdotgg/t3code/blob/main/docs/user/telemetry.md"],
        ["Timon 또는 T3 Code 설정 가져오기", "/docs/import-timon-t3-code/"],
        ["Noyau를 선택하는 이유", "/docs/why-noyau/"],
      ],
    },
    timon: {
      title: "Noyau vs Timon · 객관적 비교",
      description: "Noyau와 Timon을 확인 가능한 사실로 비교합니다. 두 AGPL-3.0 에이전트 워크스테이션, 무료 멀티유저와 SSO, 구성원별 샌드박스 vs Pro 플랜, 리뷰 파이프라인, 야간 실행, 휴대폰 접속.",
      eyebrow: "Noyau vs Timon",
      h1: "Noyau vs Timon",
      lead: "Timon과 Noyau는 닮은 점이 많습니다. 둘 다 AGPL-3.0이고, 이미 비용을 내고 있는 에이전트 CLI를 내 컴퓨터에서 실행하며, Kanban 보드, 작업별 git worktree, 리뷰를 맡는 두 번째 모델, 야간 실행, 할당량이 떨어졌을 때의 대체 수단을 갖추고 있습니다. 차이는 무료 버전이 누구를 위한 것인지, 그리고 각자가 개발자 한 명의 범위를 얼마나 넘어서는지에 있습니다.",
      citable: "요약하면, Timon(플러그인 예외가 있는 AGPL-3.0, CLA, 상표권 보유)은 Windows, macOS, Linux용의 완성도 높은 에이전트 워크스테이션으로, 오케스트레이터, 코드-리뷰-병합 파이프라인, 시각적 워크플로, Chrome 확장 프로그램, 서명된 플러그인을 제공합니다. 무료 플랜은 머신 한 대에 사용자 한 명이며, 역할을 갖춘 멀티유저는 아직 가격이 공개되지 않은 Pro 플랜에 속합니다. Noyau(AGPL-3.0, 상용 라이선스 선택 가능)는 역할을 갖춘 멀티유저, OIDC SSO, 패스키, 구성원별 Linux 샌드박스를 무료로 제공하고, 엔진이 바뀌어도 에이전트마다 하나의 메모리를 유지하며, v0.306.0부터는 야간 실행이 가능한 플랜, 두 번째 모델의 리뷰, 미션별 브라우저, Multichat도 갖추고 있습니다.",
      head: ["기능", "Noyau", "Timon"],
      rows: [
        [
          "아키텍처",
          "셀프호스팅 서버(영구 tmux 세션, systemd 또는 Docker), 휴대폰에 설치할 수 있는 웹 앱, 데스크톱 앱",
          "백그라운드 데몬(systemd, launchd 또는 Windows 예약 작업)과 데스크톱 앱, 웹 인터페이스",
        ],
        [
          "에이전트 CLI",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, ACP 에이전트, 사용자 지정 명령",
          "Claude Code, Codex, GitHub Copilot, Grok, opencode, Pi, Kimi, Ollama Cloud, Hermes, 모든 ACP 에이전트, 프로바이더 플러그인",
        ],
        [
          "계획 및 야간 실행",
          "플랜이 작업을 순서가 정해진 부분으로 나누고 부분마다 엔진을 지정. 지금 바로 또는 할당량 속도에 맞춰 야간에 실행하고 아침에 요약 제공. 예약 미션과 cron",
          "오케스트레이터가 작업을 역할별 모델이 지정된 Kanban 작업으로 나눔. 루틴, cron, GitHub/GitLab 웹훅, 시각적 워크플로, 할당량에 맞춘 야간 연속 실행",
        ],
        [
          "병합 전 리뷰",
          "보드에 작업별 브랜치, 풀 리퀘스트, 체크 결과 표시. 두 번째 모델의 리뷰(선택)",
          "코드, 리뷰, 병합 파이프라인: 작업마다 worktree 하나, 다른 모델을 쓰는 리뷰어, 테스트를 실행하는 병합 담당",
        ],
        [
          "메모리 및 할당량",
          "에이전트별 영구 메모리 하나를 계정이나 엔진 전환 후 다시 읽어 들임. 실시간 할당량을 갖춘 엔진별 여러 계정",
          "에이전트 메모리와 로컬 노트 보관함을 이후 미션에 주입. 할당량 한도에서 대화를 다음 백엔드로 이동",
        ],
        ["여러 사용자", "무료: 계정, 역할, OIDC SSO, 패스키, 감사 로그", "무료 플랜: 머신 한 대에 사용자 한 명. 역할과 그룹을 갖춘 멀티유저는 Pro 및 Cloud(가격 미공개)"],
        [
          "사람 간 격리",
          "Linux에서 각 구성원의 에이전트와 터미널이 각자의 bwrap + Landlock 샌드박스에서 실행",
          "모든 미션이 Timon의 OS 계정으로 실행. Linux에서는 Landlock, macOS에서는 macOS 샌드박스로 격리되며 Windows에서는 격리되지 않음",
        ],
        [
          "브라우저 및 Multichat",
          "직접 제어하고 주석을 달고 녹화할 수 있는 미션별 브라우저. 에이전트 옆에 노트, 작업, 파일, 터미널을 두는 Multichat",
          "미션별로 격리된 내장 브라우저(주석 및 녹화 지원). 최대 9개 에이전트를 배치하는 Multichat 그리드. Chrome 확장 프로그램",
        ],
        [
          "휴대폰",
          "푸시 알림에서 바로 답할 수 있는 설치형 웹 앱, Android APK. iPhone 및 Android 스토어 앱 심사 대기 중",
          "푸시 알림을 지원하는 휴대폰용 웹 인터페이스. Telegram",
        ],
        [
          "워크스페이스",
          "노트, Kanban 작업, 공유 파일, 캘린더, 실시간 머신 및 서비스 맵, OpenAI/Anthropic /v1 게이트웨이",
          "노트 보관함, Gmail/Calendar/Drive 커넥터, 서명된 플러그인이 제공하는 위젯, 페이지, 테마",
        ],
        ["사용 데이터", "텔레메트리 없음", "익명 사용 통계. 기본으로 켜져 있으며 끌 수 있음"],
        ["라이선스", "AGPL-3.0(상용 라이선스 선택 가능)", "플러그인 예외가 있는 AGPL-3.0-only. MIT SDK 및 템플릿. CLA"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "유료 플랜의 가격 발표를 기다리지 않고 지금 바로 여러 사용자, 역할, OIDC SSO, 패스키가 필요한 팀일 때.",
        "각 구성원의 에이전트가 다른 사람의 파일과 키에 닿지 않도록 각자의 Linux 샌드박스에 머물러야 할 때.",
        "에이전트가 엔진을 바꿔도 메모리가 함께 따라가고, 다른 도구를 위한 /v1 게이트웨이가 필요할 때.",
        "이미 Timon이나 T3 Code를 쓰고 있을 때: Noyau가 기존 설정을 가져옵니다(가져오기 가이드 참고).",
      ],
      otherWinsTitle: "Timon이 더 나은 경우",
      otherWins: [
        "Windows나 macOS에서 혼자 작업하며, 네이티브 백그라운드 서비스와 서명된 릴리스 목록으로 검증되는 설치 프로그램을 원할 때.",
        "이름이 붙은 역할(코더, 리뷰어, 병합 담당)을 갖춘 오케스트레이터와, 실행을 다시 재생할 수 있는 시각적 워크플로 캔버스를 원할 때.",
        "Chrome 확장 프로그램, Telegram 접속, Gmail/Calendar/Drive 커넥터, npm에 MIT로 공개된 플러그인 SDK를 원할 때.",
      ],
      faq: [
        [
          "Timon은 팀에서 무료로 쓸 수 있나요?",
          "Timon의 무료 플랜은 머신 한 대에 사용자 한 명용입니다. 역할을 갖춘 멀티유저 계정은 Pro 및 Cloud 플랜에 포함되며, 2026년 12월 기준으로 가격은 공개되지 않았습니다. Noyau에서는 역할을 갖춘 여러 사용자, OIDC SSO, 패스키, 구성원별 샌드박스가 무료입니다.",
        ],
        [
          "Noyau는 Timon의 포크인가요?",
          "아니요. 두 프로젝트는 서로 독립적이며, 둘 다 AGPL-3.0을 쓰고 이미 로그인해 둔 에이전트 CLI를 구동합니다. 팀, 격리, 메모리에 대해서는 서로 다른 선택을 합니다.",
        ],
        ["Timon에서 Noyau로 옮겨 올 수 있나요?", "네. Noyau는 Timon이나 T3 Code 설정을 가져옵니다. 무엇을 옮겨 오는지는 가져오기 가이드에 정리되어 있습니다."],
      ],
      sources: [
        ["Timon GitHub (README)", "https://github.com/ai-timon/timon"],
        ["Timon LICENSING.md", "https://github.com/ai-timon/timon/blob/main/LICENSING.md"],
        ["Timon TRADEMARKS.md", "https://github.com/ai-timon/timon/blob/main/TRADEMARKS.md"],
        ["Timon 요금제", "https://timon-ai.com/pricing"],
        ["Timon: 여러 계정", "https://docs.timon-ai.com/usage/multi-user"],
        ["Timon: 미션 격리", "https://docs.timon-ai.com/usage/mission-isolation"],
        ["Timon: 개인정보 보호", "https://docs.timon-ai.com/usage/privacy"],
        ["Timon CHANGELOG", "https://github.com/ai-timon/timon/blob/main/CHANGELOG.md"],
        ["Timon 또는 T3 Code 설정 가져오기", "/docs/import-timon-t3-code/"],
        ["Noyau 변경 기록", "/changelog/"],
      ],
    },
    librechat: {
      title: "Noyau vs LibreChat · 객관적 비교",
      description: "Noyau와 LibreChat 비교: tmux에서 로컬 코딩 에이전트 CLI를 오케스트레이션하는 방식 vs 셀프호스팅 멀티 프로바이더 API 채팅, MCP, 샌드박스, 비용.",
      eyebrow: "Noyau vs LibreChat",
      h1: "Noyau vs LibreChat",
      lead: "LibreChat은 AI 모델 API를 위한 다재다능한 MIT 라이선스 웹 채팅입니다. Noyau는 내 컴퓨터에서 실행되는 터미널 코딩 에이전트를 위한 커맨드 센터입니다.",
      citable: "요약하면, LibreChat은 LLM API(OpenAI, Anthropic, Google, AWS Bedrock, Ollama)에 연결해 풍부한 웹 채팅, Artifacts, Code Interpreter를 제공합니다. Noyau는 기존 구독을 그대로 사용해 로컬 코딩 에이전트 CLI(Claude Code, Codex, Gemini CLI, OpenCode)를 tmux에서 실행하며, 실시간 터미널 접근, git worktree, 멀티 계정 관리, 엔진 간 메모리를 제공합니다.",
      head: ["기능", "Noyau", "LibreChat"],
      rows: [
        [
          "AI 실행 방식",
          "로컬 에이전트 CLI를 tmux에서 실행(구독 또는 API 키)",
          "LLM API를 직접 호출(API 키, Bedrock, Azure, Ollama). v0.8.9에서 실험적 BYOM 지원",
        ],
        [
          "터미널 및 Git 워크플로",
          "클릭 한 번으로 여는 실시간 xterm 터미널, git worktree, 턴별 diff와 PR",
          "Code Interpreter와 React/HTML Artifacts를 갖춘 웹 채팅 UI",
        ],
        [
          "에이전트 협업",
          "에이전트 간 메시지 버스, 실시간 교신 맵, 공유 프로젝트 파일과 작업",
          "MCP 도구와 파일 검색을 갖춘 Agents 빌더",
        ],
        [
          "할당량 및 엔진 연속성",
          "할당량 도달 시 풀링된 계정으로 자동 전환, 메모리와 함께 스레드를 다른 CLI로 이동",
          "채팅에서 모델/프리셋 수동 전환",
        ],
        [
          "멀티유저 및 인증",
          "로컬 계정, 패스키(Face ID/Touch ID), 역할, Linux bwrap 샌드박스",
          "성숙한 멀티유저 인증, OAuth2/OIDC/LDAP, 프리셋",
        ],
        [
          "모델 게이트웨이(/v1)",
          "외부 도구용 OpenAI 및 Anthropic 게이트웨이 내장",
          "엔드포인트를 소비하는 쪽이며, 하위 CLI 콕핏으로 설계되지 않음",
        ],
        ["라이선스", "AGPL-3.0(상용 라이선스 선택 가능)", "MIT"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "코딩 에이전트에 토큰당 API 요금을 내는 대신 Claude Pro/Max나 ChatGPT/Codex CLI 구독을 활용하고 싶을 때.",
        "에이전트가 git worktree에서 실제 로컬 저장소를 수정하고, 터미널을 직접 들여다볼 수 있어야 할 때.",
        "푸시 알림을 받으며 휴대폰에서 코딩 에이전트를 모니터링하고 답장하고 싶을 때.",
      ],
      otherWinsTitle: "LibreChat이 더 나은 경우",
      otherWins: [
        "OIDC/SAML/LDAP SSO와 MIT 라이선스를 갖춘, 기업 환경에 바로 쓸 수 있는 ChatGPT 스타일 웹 앱이 필요할 때.",
        "팀이 주로 여러 클라우드 API와 채팅하거나, Artifacts를 만들거나, 브라우저 기반 Code Interpreter를 사용할 때.",
        "tmux에서 로컬 CLI 코딩 에이전트를 실행하지 않을 때.",
      ],
      faq: [
        [
          "Noyau와 LibreChat을 함께 쓸 수 있나요?",
          "네. LibreChat을 Noyau의 /v1 모델 게이트웨이에 연결하면 사용자별 키와 요청 한도로 로컬 Ollama나 vLLM 모델을 공유할 수 있고, 터미널 코딩 에이전트 관리는 Noyau로 하면 됩니다.",
        ],
        [
          "Claude Code를 원격으로 제어하려면 어느 쪽이 맞나요?",
          "LibreChat은 모델 API와 채팅하기 위해 만들어졌습니다. Noyau는 tmux에서 실행되는 Claude Code, Codex, Gemini CLI 세션을 위해 설계되었으며, 구조화된 도구 카드, 승인 요청, 모바일 알림을 제공합니다.",
        ],
      ],
      sources: [
        ["LibreChat GitHub", "https://github.com/danny-avila/LibreChat"],
        ["LibreChat 문서", "https://www.librechat.ai/docs"],
        ["Noyau 기능", "/features/"],
      ],
    },
    paseo: {
      title: "Noyau vs Paseo · 객관적 비교",
      description: "Noyau와 Paseo 비교: 셀프호스팅 AI 코딩 에이전트 오케스트레이션, 멀티유저 bwrap 샌드박스, 멀티 계정 관리, 엔진 간 메모리, Apache-2.0 vs AGPL-3.0.",
      eyebrow: "Noyau vs Paseo",
      h1: "Noyau vs Paseo",
      lead: "Noyau와 Paseo는 모두 코딩 에이전트 CLI를 내 컴퓨터에서 실행하고, 데스크톱·웹·모바일에서 제어할 수 있게 해 줍니다.",
      citable: "요약하면, Paseo(Apache-2.0)는 병렬 git worktree, 에이전트 오케스트레이션, 공개 플러그인 레지스트리(paseo.sh/plugins), 내장 종단 간 암호화 릴레이를 제공합니다. Noyau(AGPL-3.0)는 여기에 역할, 감사 로그, Linux bwrap 샌드박스를 갖춘 멀티유저 서버, 설정 가능한 멀티 계정·멀티 엔진 전환, 엔진 간 영구 메모리, 내장 노트/작업/파일, OpenAI 호환 /v1 모델 게이트웨이를 더합니다.",
      head: ["기능", "Noyau", "Paseo"],
      rows: [
        [
          "내 컴퓨터에서 실행하는 에이전트 CLI",
          "지원(Claude Code, Codex, Gemini CLI, OpenCode, ACP, 사용자 지정)",
          "지원(Claude Code, Codex, Copilot, OpenCode, Pi, Antigravity, Muse Code)",
        ],
        [
          "데스크톱, 웹, 모바일",
          "현재 웹/PWA와 Electron 데스크톱. iOS 및 Android 스토어 앱 출시 예정",
          "지원(데스크톱, 웹, 네이티브 iOS 및 Android, CLI)",
        ],
        ["Git worktree 및 에이전트 간 협업", "지원", "지원"],
        ["멀티유저 서버 및 샌드박스", "지원: 역할, 감사 로그, Linux bwrap 샌드박스", "문서화되지 않음"],
        ["멀티 계정 및 엔진 전환", "지원: 계정과 엔진 간 전환 설정 + 5시간/7일 창", "문서화되지 않음"],
        ["엔진 간 공유 메모리", "지원: CLI가 바뀌어도 유지되는 에이전트별 영구 메모리", "문서화되지 않음"],
        [
          "원격 접속",
          "WireGuard, Tailscale, Cloudflare Tunnel, 리버스 프록시(Noyau Connect 출시 예정)",
          "내장 종단 간 암호화 릴레이(getpaseo/paseo-relay) 또는 직접 연결/Tailscale",
        ],
        ["플러그인 및 모델 게이트웨이", "초기 단계의 격리된 플러그인 + /v1 OpenAI/Anthropic 게이트웨이", "공개 플러그인 레지스트리(paseo.sh/plugins)"],
        ["라이선스", "AGPL-3.0(상용 라이선스 선택 가능)", "Apache-2.0"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "서버 한 대를 팀이나 가족과 함께 쓰며 사용자별 권한, 감사 로그, Linux bwrap 샌드박스가 필요할 때.",
        "멀티 계정 관리와 함께 Claude Code, Codex, Gemini가 공유하는 하나의 영구 메모리를 원할 때.",
        "프로젝트 노트, Kanban 작업, 공유 파일, OpenAI 호환 /v1 게이트웨이를 같은 셀프호스팅 서버에서 쓰고 싶을 때.",
      ],
      otherWinsTitle: "Paseo가 더 나은 경우",
      otherWins: [
        "활발한 Discord/Reddit 커뮤니티와 공개 플러그인 레지스트리(`paseo plugin add`)가 있는 Apache-2.0 라이선스를 선호할 때.",
        "WireGuard나 Tailscale을 설정하지 않고 바로 쓸 수 있는 내장 종단 간 암호화 릴레이를 원할 때.",
      ],
      faq: [
        [
          "휴대폰에서 원격으로 접속하려면 Noyau에 클라우드 릴레이가 필요한가요?",
          "아니요. 지금도 WireGuard, Tailscale, Cloudflare Tunnel 또는 직접 운영하는 HTTPS 리버스 프록시로 휴대폰에서 셀프호스팅 Noyau에 무료로 접속할 수 있습니다. 선택 사항인 Noyau Connect도 곧 출시됩니다.",
        ],
        [
          "멀티유저 격리와 플러그인 면에서 Noyau와 Paseo는 어떻게 다른가요?",
          "Noyau는 Linux bwrap 샌드박스, 감사 로그, 멀티 계정/멀티 엔진 연속성을 갖춘 멀티유저 서버에 집중하며(초기 단계의 격리된 플러그인 포함), Paseo는 공개 플러그인 레지스트리와 암호화 릴레이를 갖춘 Apache-2.0 단일 데몬 오케스트레이션에 집중합니다.",
        ],
      ],
      sources: [
        ["Paseo GitHub", "https://github.com/getpaseo/paseo"],
        ["Paseo 라이선스(Apache-2.0)", "https://github.com/getpaseo/paseo/blob/main/LICENSE"],
        ["Paseo 플러그인", "https://paseo.sh/plugins"],
        ["Paseo Relay", "https://github.com/getpaseo/paseo-relay"],
      ],
    },
    orca: {
      title: "Noyau vs Orca · 객관적 비교",
      description: "Noyau와 Orca(stablyai/orca) 비교: 엔진 간 메모리, 노트, 샌드박스를 갖춘 차분한 멀티유저 에이전트 워크스페이스 vs Linear/Slack 연동을 갖춘 밀도 높은 worktree IDE.",
      eyebrow: "Noyau vs Orca",
      h1: "Noyau vs Orca",
      lead: "Noyau와 Orca는 모두 내 코딩 에이전트 CLI를 병렬 Git worktree에서 실행하고, 데스크톱과 모바일에서 진행 상황을 볼 수 있게 해 줍니다.",
      citable: "요약하면, Orca(stablyai/orca)는 인라인 diff 주석, Design Mode 브라우저 검사, Slack 및 Linear 연동을 갖춘 파워 유저용 고밀도 worktree IDE입니다. Noyau(AGPL-3.0)는 더 차분하고 깔끔한 커맨드 센터로, 엔진 간 영구 메모리, 내장 Obsidian 노트, Kanban 작업과 공유 파일, 실시간 머신/서비스 모니터링, 멀티유저 Linux bwrap 샌드박스, OpenAI 호환 /v1 게이트웨이를 제공합니다.",
      head: ["기능", "Noyau", "Orca"],
      rows: [
        [
          "인터페이스 및 사용성",
          "스레드 중심의 깔끔한 UI(데스크톱 및 모바일), 필요한 만큼 드러나는 복잡도",
          "헤비 파워 유저를 위한 고밀도 멀티 패널 worktree IDE",
        ],
        [
          "내 컴퓨터에서 실행하는 에이전트 CLI",
          "지원(Claude Code, Codex, Gemini CLI, OpenCode, Pi, Oh My Pi, ACP)",
          "지원(Claude Code, Codex, OpenCode, Pi, Grok)",
        ],
        ["엔진이 바뀌어도 같은 스레드", "지원: 에이전트별 영구 메모리가 CLI를 따라감", "미지원(worktree마다 별도 에이전트 세션)"],
        [
          "워크스페이스(노트, 작업, 파일)",
          "내장 Obsidian 노트, 증빙 기반 Kanban, 공유 파일",
          "코드와 diff만(외부 Linear/GitHub 보드)",
        ],
        ["멀티유저 서버 및 샌드박스", "지원: 역할, 패스키/Face ID, 감사 로그, Linux bwrap 샌드박스", "단일 사용자 데스크톱/SSH 중심"],
        ["머신 및 서비스 맵", "실시간 systemd/Docker 맵, 로그, 복구, 절전 모드", "미지원"],
        [
          "diff 리뷰 및 브라우저 미리보기",
          "내장 diff, Git, 되감기, 멀티 뷰포트 브라우저 미리보기",
          "주석 달린 diff 리뷰와 Chromium Design Mode",
        ],
        ["연동", "GitHub PR, MCP, OpenAI/Anthropic /v1 게이트웨이", "GitHub, Linear, Slack 컴패니언, orca-mcp"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "복잡한 멀티 패널 IDE가 아니라, 휴대폰에서도 편하게 쓸 수 있는 깔끔하고 차분한 인터페이스를 원할 때.",
        "Claude Code에서 Codex로 스레드를 따라가는 하나의 에이전트 메모리와 멀티 계정 할당량 전환이 필요할 때.",
        "노트, Kanban 작업, 공유 파일, 실시간 머신 모니터링, 샌드박스가 적용된 멀티유저 서버를 하나의 셀프호스팅 도구로 쓰고 싶을 때.",
      ],
      otherWinsTitle: "Orca가 더 나은 경우",
      otherWins: [
        "여러 worktree에 프롬프트를 동시에 뿌리고 Linear/Slack 워크플로와 깊게 연동되는 IDE 스타일의 고밀도 멀티 패널 콕핏을 좋아할 때.",
        "한 줄 단위 diff 주석 묶음과 Chromium Design Mode 요소 검사에 크게 의존할 때.",
      ],
      faq: [
        [
          "일상적으로 쓸 때 Noyau와 Orca는 어떻게 다른가요?",
          "Orca는 worktree, diff, 브라우저 검사, Linear/Slack을 고밀도 데스크톱 IDE 하나에 담았습니다. Noyau는 데스크톱과 휴대폰 모두에서 UI를 차분하고 읽기 쉽게 유지하면서, 엔진 간 공유 메모리, 노트/Kanban/파일, 머신 모니터링, 멀티유저 Linux 샌드박스를 더합니다.",
        ],
        [
          "Noyau에서도 에이전트를 Git worktree로 격리할 수 있나요?",
          "네. Noyau는 에이전트별 Git 브랜치와 worktree, 실시간 diff, 되감기를 지원하며, Linux에서는 멀티유저 샌드박스도 함께 제공합니다.",
        ],
      ],
      sources: [
        ["Orca GitHub", "https://github.com/stablyai/orca"],
      ],
    },
    "claude-code": {
      title: "Noyau vs Claude Code 단독 사용(Remote Control) · 객관적 비교",
      description: "Claude Code를 이미 쓰고 있다면 Noyau가 필요할까요? Remote Control과 Claude 앱을 쓰는 Claude Code를 Noyau와 비교합니다: 엔진, 엔진 간 메모리, 데이터 경로, 계정, 팀.",
      eyebrow: "Noyau vs Claude Code 단독 사용",
      h1: "Noyau vs Claude Code 단독 사용",
      lead: "Noyau는 Claude Code를 대체하지 않고 실행합니다. 진짜 질문은 Anthropic의 Remote Control이 포함된 Claude Code만으로 충분한지, 아니면 그 주변에 셀프호스팅 워크스페이스가 필요한지입니다.",
      citable: "요약하면, Claude Code의 Remote Control은 내 컴퓨터에서 실행 중인 Claude Code 세션을 Anthropic API를 거쳐 claude.ai/code 및 Claude iOS/Android 앱에 연결합니다(Pro, Max, Ultra, Team, Enterprise 플랜 전용이며 API 키로는 사용할 수 없습니다). Noyau는 무료 오픈소스(AGPL-3.0) 셀프호스팅 워크스페이스로, Claude Code를 Codex, Gemini CLI, OpenCode 등 다른 CLI와 함께 tmux에서 실행하고, 엔진이 바뀌어도 에이전트마다 하나의 메모리를 유지하며, 할당량 한도에서 계정을 전환할 수 있고, 인터페이스를 내 컴퓨터에서 직접 제공합니다.",
      head: ["기능", "Noyau", "Claude Code 단독"],
      rows: [
        [
          "정체",
          "Claude Code를 포함한 에이전트 CLI를 실행하고 관리하는 셀프호스팅 워크스페이스",
          "Anthropic의 공식 코딩 에이전트(터미널, IDE, 데스크톱 앱, 웹)",
        ],
        [
          "휴대폰 및 브라우저 접속",
          "LAN, Tailscale, WireGuard 또는 리버스 프록시를 통해 내 컴퓨터가 제공하는 웹 앱/PWA. iOS 및 Android 스토어 앱 출시 예정",
          "claude.ai/code와 Claude iOS/Android 앱에서 Remote Control",
        ],
        [
          "대화가 오가는 경로",
          "내 기기와 내 컴퓨터 사이. 프롬프트는 사용하는 AI 프로바이더에게만 전달",
          "Anthropic API를 경유. Remote Control 연결 중에는 대화 기록이 Anthropic 서버에 저장",
        ],
        [
          "엔진",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Grok Build, Copilot, Kiro, Pi, ACP 에이전트, 사용자 지정 명령",
          "Claude 모델",
        ],
        [
          "엔진 간 메모리",
          "에이전트마다 하나의 영구 메모리, 엔진이 바뀌면 다시 읽어 들임",
          "Claude Code 안의 CLAUDE.md와 자동 메모리",
        ],
        [
          "여러 계정",
          "프로필당 여러 Claude 계정. 5시간 또는 7일 한도에서 다른 계정이나 엔진으로 전환(선택)",
          "한 번에 하나의 로그인, /login으로 변경",
        ],
        [
          "팀",
          "멀티유저 서버: 역할, 패스키, OIDC SSO, 감사 로그, 멤버별 Linux bwrap 샌드박스",
          "Anthropic 관리 설정에서 관리하는 Team 및 Enterprise 플랜",
        ],
        [
          "지원하는 로그인 방식",
          "Claude Code가 쓰는 모든 방식: claude.ai 구독, API 키, Bedrock, 게이트웨이",
          "Remote Control은 claude.ai 플랜 필요. API 키, Bedrock, 사용자 지정 ANTHROPIC_BASE_URL, Zero Data Retention에서는 사용 불가",
        ],
        ["라이선스", "AGPL-3.0, 무료(상용 라이선스 선택 가능)", "독점 소프트웨어, Claude 플랜에 포함"],
      ],
      noyauWinsTitle: "Noyau를 추가해야 할 때",
      noyauWins: [
        "두 개 이상의 엔진(Claude Code와 Codex, Gemini CLI 또는 OpenCode)을 쓰며, 공유 메모리와 함께 한곳에서 관리하고 싶을 때.",
        "벤더 릴레이에 의존하지 않는 원격 접속이 필요할 때. Remote Control을 쓸 수 없는 API 키, Bedrock, 게이트웨이 환경도 포함됩니다.",
        "컴퓨터를 팀이나 가족과 함께 쓰며 별도 계정, SSO, 감사 로그, 샌드박스가 필요할 때.",
      ],
      otherWinsTitle: "Claude Code만으로 충분한 경우",
      otherWins: [
        "Claude Code만 사용하고, 따로 서버를 운영하지 않고 휴대폰의 Claude 앱으로 공식 경로를 쓰고 싶을 때.",
        "클라우드 세션, Claude Desktop, 기기 간 동기화되는 서브에이전트와 워크플로 등 Anthropic의 통합 기능을 처음부터 끝까지 쓰고 싶을 때.",
        "Claude 플랜을 쓰고 있으며 다른 엔진, 공유 메모리, 팀 관리가 필요 없을 때.",
      ],
      faq: [
        [
          "Noyau를 설치해도 Claude Code가 필요한가요?",
          "네. Noyau는 내 컴퓨터에 설치된 공식 Claude Code CLI를 내 로그인으로 실행하고, 각 세션을 읽기 쉬운 스레드로 보여 주며, 클릭 한 번으로 실제 터미널을 열 수 있습니다.",
        ],
        [
          "Noyau와 함께 Claude Code Remote Control을 계속 쓸 수 있나요?",
          "네. Remote Control은 Claude Code의 기능이며 Noyau가 이를 끄지 않습니다. 많은 사람이 모든 에이전트, 엔진, 계정은 하나의 셀프호스팅 인터페이스인 Noyau로 관리하고, 직접 시작한 세션은 Claude 앱으로 사용합니다.",
        ],
      ],
      sources: [
        ["Claude Code Remote Control", "https://code.claude.com/docs/en/remote-control"],
        ["Claude Code 개요", "https://code.claude.com/docs/en/overview"],
        ["웹에서 Claude Code 사용", "https://code.claude.com/docs/en/claude-code-on-the-web"],
        ["Noyau를 선택하는 이유", "/docs/why-noyau/"],
      ],
    },
    "cursor-cloud-agents": {
      title: "Noyau vs Cursor Cloud Agents(Grok Build, 구 Background Agents) · 객관적 비교",
      description: "Noyau와 Cursor Cloud Agents(현재 Grok Build Cloud Agents, 구 Background Agents)를 비교합니다: 내 컴퓨터 vs 벤더 클라우드 VM, 엔진, 구독, 팀 접근, 비용.",
      eyebrow: "Noyau vs Cursor Cloud Agents",
      h1: "Noyau vs Cursor Cloud Agents",
      lead: "Cursor의 Background Agents는 Cloud Agents가 되었고, 현재는 Grok Build라는 이름으로 문서화되어 있습니다. 이 에이전트는 벤더가 관리하는 클라우드 VM에서 실행됩니다. Noyau는 내가 소유한 컴퓨터에서 에이전트를 실행합니다.",
      citable: "요약하면, Cursor Cloud Agents(현재 Grok Build Cloud Agents, 구 Background Agents)는 저장소를 격리된 클라우드 VM에 복제하고, 내 컴퓨터가 꺼져 있어도 여러 에이전트를 병렬로 실행할 수 있으며, 데스크톱 앱, cursor.com/agents, iOS, Slack, GitHub, Linear 또는 API에서 시작할 수 있고, 유료 플랜의 사용량을 소모합니다. Noyau는 Claude Code, Codex, Gemini CLI, Cursor CLI 등 여러 에이전트를 이미 가진 구독으로 내 컴퓨터나 서버에서 실행하며, 엔진이 바뀌어도 에이전트마다 하나의 메모리를 유지하고, 데스크톱과 휴대폰용 셀프호스팅 인터페이스를 제공합니다.",
      head: ["기능", "Noyau", "Cursor Cloud Agents"],
      rows: [
        [
          "에이전트 실행 위치",
          "내 컴퓨터나 서버의 영구 tmux 세션",
          "벤더가 관리하는 격리된 클라우드 VM(도구 실행용 셀프호스팅 머신 사용 가능)",
        ],
        [
          "코드 접근",
          "로컬 작업 사본과 git worktree. 업로드할 것 없음",
          "GitHub, GitLab, Azure DevOps 또는 Bitbucket에서 저장소 복제. 변경 사항은 브랜치로 푸시",
        ],
        [
          "엔진 및 모델",
          "Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor CLI, Grok Build, Copilot, Kiro, Pi, ACP 에이전트",
          "벤더 에이전트 안에서 엄선된 모델",
        ],
        [
          "비용",
          "무료 오픈소스. 이미 가진 구독이나 API 키 사용",
          "모델 요율로 플랜 사용량 차감. Premium, Teams, Enterprise 또는 레거시 유료 플랜 필요",
        ],
        [
          "에이전트를 시작하고 제어하는 곳",
          "웹 앱/PWA와 데스크톱 앱. 휴대폰은 LAN, VPN 또는 터널로",
          "데스크톱 앱, cursor.com/agents, iOS 앱, Android PWA, Slack, Teams, GitHub, Linear, Jira, API",
        ],
        ["내 컴퓨터가 꺼져 있어도 실행", "Noyau를 항상 켜져 있는 머신(홈 서버, VPS)에서 실행하는 경우에만", "가능"],
        ["엔진 간 메모리", "에이전트마다 하나의 영구 메모리, 엔진 변경 후 다시 읽어 들임", "벤더 에이전트 내부에서만"],
        [
          "팀",
          "셀프호스팅 계정, 역할, OIDC SSO, 감사 로그, 멤버별 Linux bwrap 샌드박스",
          "공유 에이전트, 팀 서비스 계정, 저장소 접근 검사를 갖춘 벤더 팀",
        ],
        ["라이선스", "AGPL-3.0(상용 라이선스 선택 가능)", "독점 호스팅 서비스"],
      ],
      noyauWinsTitle: "Noyau를 선택해야 할 때",
      noyauWins: [
        "코드, 비밀 정보, 에이전트를 벤더 VM이 아닌 내 컴퓨터나 서버에 두고 싶을 때.",
        "이미 Claude Code, Codex 또는 Gemini CLI 요금을 내고 있어서 에이전트 실행마다 별도 사용량 청구를 받고 싶지 않을 때.",
        "여러 엔진을 섞어 쓰며 에이전트별 메모리, 멀티 계정 전환, 셀프호스팅 팀 워크스페이스가 필요할 때.",
      ],
      otherWinsTitle: "Cursor Cloud Agents가 더 나은 경우",
      otherWins: [
        "머신을 켜 두지 않고도 관리형 클라우드 환경, 스냅샷, 원격 데스크톱 제어로 여러 에이전트를 병렬 실행하고 싶을 때.",
        "팀이 Slack, Linear, Jira 또는 GitHub 댓글에서 일하며 그 자리에서 바로 에이전트를 시작하고 싶을 때.",
        "스크린샷, 동영상, 로그가 첨부된 바로 머지 가능한 풀 리퀘스트를 별도 설정 없이 받고 싶을 때.",
      ],
      faq: [
        [
          "Cursor Background Agents와 Cloud Agents는 같은 건가요?",
          "네. Background Agents는 Cloud Agents로 이름이 바뀌었고, 현재 문서에서는 Grok Build라는 이름으로 소개됩니다. 노트북이 아니라 격리된 클라우드 VM에서 실행됩니다.",
        ],
        [
          "Cursor 백그라운드 에이전트의 셀프호스팅 대안이 있나요?",
          "Noyau가 그중 하나입니다. 에이전트를 내 컴퓨터나 서버의 tmux에서 계속 실행하고, 데스크톱이나 휴대폰에서 시작하고 지켜볼 수 있으며, Claude Code, Codex, Gemini CLI, OpenCode, Cursor CLI와 함께 작동합니다. 대신 Noyau가 실행되는 머신은 켜져 있어야 합니다.",
        ],
      ],
      sources: [
        ["Cloud Agents 문서", "https://docs.grok.com/build/agents-window/cloud-agent"],
        ["Noyau를 선택하는 이유", "/docs/why-noyau/"],
      ],
    },
    "coding-agents": {
      title: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI 비교(2026) · Noyau",
      description: "코딩 에이전트 CLI 5종 비교: Claude Code, Codex, OpenCode, GitHub Copilot CLI, Kiro CLI. Noyau에서의 라이선스, 모델, 여러 계정, 실시간 할당량, 요청 한도 도달 시 전환, 메모리 인계.",
      eyebrow: "코딩 에이전트 CLI 비교",
      h1: "Claude Code vs Codex vs OpenCode vs Copilot CLI vs Kiro CLI",
      lead: "하나만 고를 필요는 없습니다. Noyau는 다섯 가지를 모두 내 컴퓨터에서 각자의 tmux 세션으로 실행하지만, 통합 수준은 서로 다릅니다. 각각이 어떤 지원을 받는지 정리했습니다.",
      citable: "요약하면, Noyau는 Claude Code, Codex, OpenCode, GitHub Copilot CLI, Kiro CLI를 비롯해 약 20개의 에이전트 CLI를 내 컴퓨터의 tmux에서 실행합니다. 가장 깊이 통합된 것은 Claude Code와 Codex로, 여러 계정, 실시간 5시간 및 주간 할당량, 한도 도달 시 다른 계정으로의 자동 전환, 에이전트가 다른 엔진으로 옮겨 갈 때의 기록 인계를 지원합니다. OpenCode, Copilot CLI, Kiro CLI는 모델 선택기와 해당 폴더의 최근 세션 재개를 지원하며, Noyau는 이들에 대해 플랜 배지를 표시하지만 할당량은 읽지 않습니다.",
      head: ["Noyau에서", "Claude Code", "Codex", "OpenCode", "Copilot CLI", "Kiro CLI"],
      rows: [
        ["제작사 및 라이선스", "Anthropic, 독점", "OpenAI, Apache-2.0", "오픈소스, MIT", "GitHub, 독점", "AWS, 독점"],
        [
          "Noyau의 실행 방식",
          "내장 통합",
          "내장 통합",
          "tmux에서 실행하는 레지스트리 CLI",
          "tmux에서 실행하는 레지스트리 CLI",
          "tmux에서 실행하는 레지스트리 CLI",
        ],
        ["브라우저에서 설치", "클릭 한 번(관리자)", "클릭 한 번(관리자)", "가능(npm)", "가능(npm)", "가능(설치 스크립트, Windows는 수동)"],
        ["모델 선택기", "지원, 설치된 CLI에서 읽음", "지원, CLI의 모델 캐시에서 읽음", "지원", "지원, 고정 목록", "지원"],
        ["재개", "같은 스레드", "같은 스레드", "폴더의 최근 세션", "폴더의 최근 세션", "폴더의 최근 세션"],
        ["프로필당 여러 계정", "지원, API 라우터 포함", "지원", "지원", "로그인 하나", "로그인 하나"],
        ["실시간 할당량", "5시간 및 7일 창", "요청 한도 창", "플랜 배지만", "플랜 배지만", "플랜 배지만"],
        [
          "한도 도달 시 전환",
          "다른 Claude 계정으로, 또는 Codex나 Antigravity로(선택)",
          "다른 Codex 계정으로, 또는 Claude나 Antigravity로(선택)",
          "미지원",
          "미지원",
          "미지원",
        ],
        ["다른 엔진으로 기록 인계", "지원", "지원", "미지원", "미지원", "미지원"],
      ],
      noyauWinsTitle: "Claude Code나 Codex를 고를 때",
      noyauWins: [
        "긴 작업을 실행하며, 5시간 또는 주간 한도에 걸리면 Noyau가 다른 계정이나 엔진에서 작업을 이어 가기를 원할 때.",
        "에이전트를 다른 엔진으로 옮기고 새 엔진이 기존 기록을 다시 읽기를 원할 때.",
        "모든 계정의 할당량을 한 화면에서 보고 싶을 때.",
      ],
      otherWinsTitle: "OpenCode, Copilot CLI 또는 Kiro CLI를 고를 때",
      otherWins: [
        "모델 프로바이더를 직접 고를 수 있는 오픈소스 에이전트를 원할 때(OpenCode).",
        "팀이 이미 GitHub Copilot 요금을 내고 있거나 AWS와 Kiro를 쓰고 있을 때.",
        "휴대폰에서 접속할 수 있는 영구 세션에서 세션 재개와 모델 선택기만 있으면 충분할 때.",
      ],
      faq: [
        [
          "Noyau에서 Claude Code, Codex, OpenCode를 동시에 실행할 수 있나요?",
          "네. 각 에이전트는 내 컴퓨터의 독립된 tmux 세션이므로, 같은 프로젝트에서 여러 엔진을 나란히 실행할 수 있고 원하면 각각 별도의 Git worktree에서 작업하게 할 수도 있습니다.",
        ],
        [
          "다른 에이전트나 ACP 에이전트는 어떻게 되나요?",
          "Noyau는 Gemini CLI, Antigravity, Cursor CLI, Grok Build, Pi, Amp, Goose, Aider, Qwen Code 등도 지원하며, 모든 Agent Client Protocol(ACP) 에이전트를 위한 범용 항목도 있습니다. 명령어를 입력하면 Noyau가 이를 스레드로 보여 줍니다.",
        ],
      ],
      sources: [
        ["Claude Code 개요", "https://code.claude.com/docs/en/overview"],
        ["Codex CLI", "https://developers.openai.com/codex/cli"],
        ["OpenCode 문서", "https://opencode.ai/docs"],
        ["GitHub Copilot CLI", "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli"],
        ["Kiro CLI", "https://kiro.dev/docs/cli/"],
        ["Agent Client Protocol", "https://agentclientprotocol.com"],
      ],
    },
  },
  usecasesHub: {
    title: "활용 사례 · Noyau",
    description: "Noyau 실전 워크플로: 휴대폰에서 Claude Code와 Codex 제어, 메모리를 유지한 채 에이전트의 엔진 전환, 샌드박스가 적용된 팀 서버 운영.",
    eyebrow: "활용 사례",
    h1: "Noyau로 만들고 운영하는 것들.",
    lead: "이동 중인 1인 개발자부터 Linux 머신 한 대를 함께 쓰는 소규모 팀까지, 실용적인 구성을 소개합니다.",
    citable: "Noyau는 흔히 쓰이는 구성을 지원합니다. 휴대폰에서 Claude Code, Codex, Gemini CLI 제어하기, 하나의 공유 메모리로 긴 코딩 작업을 엔진 간에 옮기기, Linux bwrap 샌드박스와 /v1 모델 게이트웨이를 갖춘 멀티유저 AI 코딩 워크스페이스 운영하기, 포트를 열지 않고 Tailscale로 에이전트에 접속하기, 5시간 또는 주간 한도에서도 에이전트 작업 이어 가기, OpenID Connect SSO(Authentik, Keycloak, Entra ID)로 팀 로그인하기 등입니다. 가이드에서는 일상적인 작업도 다룹니다. Claude Code나 Codex 작업 완료 시 알림 받기, 한 저장소에서 여러 에이전트 병렬 실행하기, 터미널이나 SSH를 닫은 뒤에도 계속 실행하기, 에이전트가 바꾼 내용 검토하기, 에이전트 예약 실행하기, 채팅에 붙여 넣지 않고 API 키 전달하기, OpenAI 호환 API로 로컬 Ollama 모델을 팀과 공유하기, 웹 인터페이스에서 Claude나 ChatGPT 구독 사용하기 등입니다.",
    cards: [
      {
        key: "phone",
        title: "휴대폰에서 Claude Code와 Codex 제어하기",
        summary: "QR 코드로 페어링하고, Face ID나 지문으로 잠금을 해제하고, 어디서나 승인 요청에 답하고 푸시 알림을 받습니다.",
      },
      {
        key: "quota",
        title: "엔진이 바뀌어도 에이전트를 따라가는 메모리",
        summary: "작업을 Claude Code, Codex, Antigravity 사이에서 옮기면 다음 엔진이 메모리를 다시 읽어 들입니다.",
      },
      {
        key: "team",
        title: "팀을 위한 샌드박스 AI 에이전트 서버 운영하기",
        summary: "격리된 멤버별 bwrap 샌드박스, 감사 로그, 공유 프로젝트 파일, /v1 Ollama 게이트웨이를 갖춘 Linux 서버 한 대.",
      },
      {
        key: "tailscale",
        title: "Tailscale로 휴대폰에서 Claude Code 사용하기",
        summary: "포트를 열 필요 없이, 정식 HTTPS 인증서와 .ts.net 주소가 이미 담긴 QR 코드로 접속합니다.",
      },
      {
        key: "sso",
        title: "Authentik 또는 Keycloak으로 팀 로그인",
        summary: "PKCE를 적용한 OpenID Connect SSO, 계정 생성 통제, 멤버별 권한.",
      },
      {
        key: "limits",
        title: "5시간 또는 주간 한도에서도 에이전트 작업 이어 가기",
        summary: "Noyau가 에이전트를 내 다른 계정으로, 허용한 경우 다른 엔진으로 옮기고 작업을 재개합니다.",
      },
      {
        key: "notify",
        title: "코딩 에이전트가 끝나거나 응답이 필요할 때 알림 받기",
        summary: "에이전트가 작업을 마치거나, 질문하거나, 승인을 요청하면 휴대폰이나 데스크톱으로 푸시 알림을 보내고, 백그라운드 작업이 도는 동안에는 조용히 기다립니다.",
      },
      {
        key: "parallel",
        title: "같은 저장소에서 여러 코딩 에이전트 병렬 실행하기",
        summary: "에이전트마다 git worktree와 브랜치 하나, 모든 스레드를 나란히, 턴마다 diff 확인.",
      },
      {
        key: "persistent",
        title: "터미널을 닫아도 Claude Code 계속 실행하기",
        summary: "각 에이전트는 자체 tmux 세션에서 실행되므로 탭, 앱, SSH를 닫아도 멈추지 않습니다.",
      },
      {
        key: "review",
        title: "AI 에이전트가 바꾼 내용을 main에 반영하기 전에 검토하기",
        summary: "턴별, 미커밋, 브랜치별 diff와 종료 코드가 포함된 도구 호출을 확인한 뒤, 초안으로 작성된 커밋과 풀 리퀘스트를 검토합니다.",
      },
      {
        key: "schedule",
        title: "AI 코딩 에이전트가 알아서 작업하도록 예약하기",
        summary: "반복 프롬프트, 웹훅 트리거, 주기적으로 진행되는 미션을 승인 모드와 알림과 함께 실행합니다.",
      },
      {
        key: "secrets",
        title: "채팅에 붙여 넣지 않고 에이전트에게 API 키 전달하기",
        summary: "키는 내 컴퓨터의 0600 비공개 파일에 저장되고, 에이전트는 그 경로만 받습니다.",
      },
      {
        key: "gateway",
        title: "하나의 API로 로컬 모델을 팀과 공유하기",
        summary: "Ollama나 vLLM 앞에 OpenAI 호환 /v1 엔드포인트 하나를 두고, 사람마다 키, 모델, 한도를 지정합니다.",
      },
      {
        key: "subscription",
        title: "웹 인터페이스에서 Claude 또는 ChatGPT 플랜 사용하기",
        summary: "내 플랜으로 로그인한 Claude Code와 Codex를 실시간 할당량과 함께 웹, 데스크톱, 휴대폰 인터페이스에서 사용합니다.",
      },
    ],
  },
  usecases: {
    notify: {
      title: "Claude Code나 Codex가 끝나거나 승인이 필요할 때 알림 받는 방법 · Noyau",
      description: "Claude Code, Codex, Gemini CLI가 작업을 마치거나, 답을 기다리거나, 승인을 요청하면 터미널을 지켜보지 않아도 휴대폰이나 데스크톱으로 푸시 알림을 받을 수 있습니다.",
      eyebrow: "가이드 · 알림",
      h1: "코딩 에이전트가 끝나거나 응답이 필요할 때 알림 받기.",
      lead: "몇 분마다 터미널을 확인하지 마세요. 작업이 끝났을 때, 질문에서 막혔을 때, 승인을 기다릴 때 에이전트가 알려 줍니다.",
      citable: "Claude Code, Codex, Gemini CLI가 작업을 마치거나 승인이 필요할 때 알림을 받으려면 에이전트를 Noyau(무료, 오픈소스, 셀프호스팅) 안에서 실행하세요. Noyau는 각 에이전트의 훅과 화면을 읽어, 에이전트가 답을 기다리거나, 승인을 요청하거나, 턴을 마치거나, 할당량이 초기화될 때 휴대폰, 데스크톱 앱 또는 브라우저로 푸시 알림을 보냅니다. 에이전트의 백그라운드 명령이나 서브에이전트가 아직 실행 중일 때는 알림을 보내지 않으며, 받을 알림은 엔진별로 선택할 수 있습니다.",
      stepsTitle: "세 단계로 설정하기",
      steps: [
        [
          "Noyau에서 에이전트 시작하기",
          "명령어 하나로 Noyau를 백그라운드 서비스로 설치하고, 거기서 Claude Code, Codex, Gemini CLI를 각각 내 컴퓨터의 독립된 tmux 세션으로 실행합니다.",
        ],
        [
          "알림 켜기",
          "웹 앱, 데스크톱 앱(macOS, Windows, Linux) 또는 `noyau qr`로 페어링한 휴대폰에서 알림을 허용합니다.",
        ],
        [
          "알림에서 바로 응답하기",
          "알림을 탭하면 에이전트의 스레드가 열립니다. 질문에 답하거나, 작업을 승인 또는 거부하거나, 최종 답변을 읽을 수 있습니다.",
        ],
      ],
      faq: [
        [
          "터미널을 지켜보지 않고 Claude Code 작업이 끝났는지 어떻게 알 수 있나요?",
          "Noyau에서 실행하세요. Claude Code의 훅은 턴이 끝날 때마다, 그리고 승인 요청이 있을 때마다 이를 알립니다. Noyau가 훅을 대신 설정해 주고, 이를 페어링한 모든 기기에 스레드 링크가 담긴 푸시 알림으로 보냅니다.",
        ],
        [
          "긴 백그라운드 작업 중에 몇 분마다 알림이 오나요?",
          "아니요. Noyau는 턴이 끝난 뒤 약 20초를 기다리고, 에이전트의 백그라운드 명령이나 서브에이전트가 아직 실행 중이면 알림을 보내지 않습니다. 그래서 긴 작업이 끝나면 \"완료\" 알림 한 번만 받게 됩니다.",
        ],
      ],
      links: [
        ["feature-phone", "휴대폰 앱"],
        ["mobile", "모바일 앱 및 PWA"],
        ["download", "Noyau 설치"],
      ],
    },
    parallel: {
      title: "한 저장소에서 Claude Code나 Codex 에이전트 여러 개를 병렬로 실행하는 방법 · Noyau",
      description: "같은 프로젝트에서 여러 AI 코딩 에이전트를 서로 덮어쓰지 않게 동시에 실행하세요. 에이전트마다 git worktree와 브랜치 하나, 턴별 diff, 서로 협업하는 에이전트.",
      eyebrow: "가이드 · 병렬 에이전트",
      h1: "같은 저장소에서 여러 코딩 에이전트를 병렬로 실행하기.",
      lead: "두 에이전트가 같은 체크아웃을 수정하면 서로의 파일을 덮어씁니다. 각각에 별도의 worktree와 브랜치를 주고, 한 화면에서 모두 지켜보세요.",
      citable: "한 저장소에서 여러 Claude Code, Codex, Gemini CLI 에이전트를 충돌 없이 병렬로 실행하려면, \"새 에이전트마다 별도의 git worktree에서 작업\" 옵션을 켠 상태로 Noyau에서 시작하세요. 그러면 각 에이전트는 별도 폴더의 전용 브랜치에서 작업하고, Noyau는 모든 스레드를 나란히 보여 주며 턴별 diff와 아직 작업 중인 에이전트를 표시합니다. 각 브랜치는 준비되었을 때 머지하면 되고, 에이전트 팀이 하나의 미션을 나눠 맡아 서로 메시지를 주고받을 수도 있습니다.",
      stepsTitle: "방법",
      steps: [
        [
          "프로젝트에서 worktree 켜기",
          "프로젝트 설정에서 \"새 에이전트마다 별도의 git worktree에서 작업\"을 켭니다(또는 프로젝트의 noyau.json에서 설정합니다).",
        ],
        [
          "작업마다 에이전트 하나씩 시작하기",
          "각 에이전트는 자체 브랜치와 폴더를 받습니다. 에이전트마다 Claude Code, Codex, Gemini CLI 또는 다른 엔진을 고르세요.",
        ],
        [
          "각 브랜치 검토 후 머지하기",
          "Git 패널에서 각 에이전트의 diff를 턴별 또는 브랜치별로 확인하고, 커밋, 푸시, 풀 리퀘스트 초안을 받아 볼 수 있습니다.",
        ],
      ],
      faq: [
        [
          "AI 코딩 에이전트 두 개가 같은 git 저장소에서 동시에 작업할 수 있나요?",
          "네, 각각 별도의 git worktree에서 작업한다면 가능합니다. Noyau는 에이전트마다 전용 브랜치에 worktree를 하나씩 만들어 주므로, 머지하기 전까지 서로의 수정이 섞이지 않습니다.",
        ],
        [
          "에이전트끼리 따로 놀지 않고 협업하게 할 수 있나요?",
          "네. \"팀 시작\"을 누르면 여러 에이전트가 하나의 미션으로 시작해 작업을 나누고 서로 메시지를 주고받으며, 각자의 스레드를 따로 지켜볼 수 있습니다.",
        ],
      ],
      links: [
        ["feature-agents", "에이전트와 Git"],
        ["feature-collaboration", "에이전트 팀"],
        ["doc-noyau-json", "noyau.json의 worktree 설정"],
      ],
    },
    persistent: {
      title: "터미널이나 SSH를 닫은 뒤에도 Claude Code를 계속 실행하는 방법 · Noyau",
      description: "터미널이나 브라우저 탭을 닫거나 SSH 연결이 끊겨도 Claude Code, Codex, Gemini CLI가 계속 실행되게 하세요. 어떤 기기에서든 다시 여는 영구 tmux 세션.",
      eyebrow: "가이드 · 영구 에이전트",
      h1: "터미널을 닫아도 Claude Code 계속 실행하기.",
      lead: "터미널이나 탭을 닫거나 SSH 연결이 끊겼다고 두 시간짜리 작업이 날아가서는 안 됩니다.",
      citable: "터미널을 닫거나 SSH 연결이 끊긴 뒤에도 Claude Code, Codex, Gemini CLI를 계속 실행하려면 Noyau를 통해 실행하세요. 각 에이전트는 백그라운드 서비스가 관리하는 자체 tmux 세션에서 실행되므로 탭, 앱, 연결을 닫아도 계속 작업하며, Noyau가 재시작되거나 업데이트되어도 살아남습니다. 나중에 브라우저, 데스크톱 앱 또는 휴대폰에서 같은 스레드를 다시 열면 됩니다. 밤새 이어져야 하는 작업이라면 데스크톱, 홈 서버, VPS처럼 항상 켜져 있는 머신에 Noyau를 설치하세요.",
      stepsTitle: "작동 방식",
      steps: [
        [
          "작업을 수행할 머신에 Noyau 설치하기",
          "백그라운드 서비스(Linux는 systemd, macOS는 LaunchAgent, Windows는 WSL2)로 실행되며 머신이 켜질 때 함께 시작됩니다.",
        ],
        ["Noyau에서 에이전트 시작하기", "각 에이전트는 자체 tmux 세션에서 실행되므로 브라우저나 데스크톱 앱을 닫아도 멈추지 않습니다."],
        ["어디서든 다시 돌아오기", "다른 컴퓨터나 휴대폰에서 스레드를 여세요. 에이전트가 작업 중일 때 보낸 메시지는 차례를 기다립니다."],
      ],
      faq: [
        [
          "SSH 세션이 끊기면 왜 Claude Code가 멈추나요?",
          "Claude Code가 그 셸의 자식 프로세스로 실행되기 때문입니다. tmux나 screen을 쓰면 계속 살아 있지만, 원시 터미널에 직접 다시 붙어야 합니다. Noyau는 모든 에이전트를 대신 tmux에서 실행하고, 어떤 기기에서든 읽기 쉬운 스레드로 보여 줍니다.",
        ],
        [
          "Noyau가 재시작되거나 업데이트되어도 에이전트가 계속 실행되나요?",
          "네. 에이전트 세션은 Noyau 서버 프로세스 바깥의 tmux에 있으며, Noyau는 재시작이나 업데이트 후 세션에 다시 연결합니다.",
        ],
      ],
      links: [
        ["feature-collaboration", "백그라운드 에이전트"],
        ["doc-remote-access", "원격 접속"],
        ["download", "Noyau 설치"],
      ],
    },
    review: {
      title: "AI 코딩 에이전트가 바꾼 내용을 머지 전에 검토하는 방법 · Noyau",
      description: "Claude Code나 Codex가 정확히 무엇을 바꿨는지 확인하세요. 턴별·미커밋·브랜치 전체 diff, 종료 코드가 포함된 도구 호출, 검토용 커밋과 풀 리퀘스트 초안.",
      eyebrow: "가이드 · 코드 리뷰",
      h1: "AI 에이전트가 바꾼 내용을 main에 반영하기 전에 검토하기.",
      lead: "에이전트는 한 턴에 수십 개 파일을 건드릴 수 있습니다. 머지하기 전에 에이전트 전용 브랜치에서 변경 사항을 턴별로 읽어 보세요.",
      citable: "Claude Code나 Codex 같은 AI 코딩 에이전트가 만든 변경 사항을 검토하려면 Noyau에서 실행하세요. 각 스레드에는 턴마다의 diff, 커밋되지 않은 변경, 브랜치 전체를 보여 주는 Git 패널이 있고, 확인할 수 있도록 커밋 메시지, 푸시, 풀 리퀘스트 초안을 작성해 줍니다. 도구 호출은 종료 코드와 출력이 담긴 카드로 표시됩니다. 에이전트마다 git worktree를 하나씩 두면, 머지하기 전까지 작업이 해당 브랜치에만 남습니다.",
      stepsTitle: "세 단계 리뷰 흐름",
      steps: [
        ["에이전트가 자체 브랜치에서 작업하게 하기", "프로젝트에서 에이전트별 worktree를 켜면 변경 사항이 전용 브랜치에만 남습니다."],
        ["턴별 diff 읽기", "Git 패널을 열어 각 턴이 바꾼 내용, 커밋되지 않은 작업, 또는 기준 브랜치 대비 전체 브랜치를 확인합니다."],
        ["커밋, 푸시, 풀 리퀘스트 열기", "Noyau가 커밋 메시지와 풀 리퀘스트 초안을 작성하면, 수정한 뒤 확정합니다."],
      ],
      faq: [
        [
          "Claude Code가 어떤 파일을 수정했는지 어떻게 확인하나요?",
          "Noyau에서는 각 턴의 도구 호출이 카드로 묶여 표시되고, Git 패널에서 해당 턴, 커밋되지 않은 작업 또는 브랜치 전체에 대해 변경된 파일과 diff를 볼 수 있습니다.",
        ],
        [
          "마음에 들지 않는 턴을 되돌릴 수 있나요?",
          "그 턴을 시작한 메시지를 수정하면 에이전트가 그 직전 시점부터 대화를 다시 시작합니다. 파일 변경은 자동으로 되돌려지지 않으므로 Git에서 버려야 하는데, 에이전트가 자체 브랜치에서 작업한다면 간단합니다.",
        ],
      ],
      links: [
        ["feature-agents", "에이전트와 Git"],
        ["doc-using", "Noyau 사용하기"],
        ["download", "Noyau 설치"],
      ],
    },
    schedule: {
      title: "AI 코딩 에이전트를 매일 밤 실행되도록 예약하는 방법 · Noyau",
      description: "Claude Code, Codex 등 코딩 에이전트를 일정이나 웹훅으로 실행하거나, 주기적으로 진행하는 미션을 맡기세요. 승인 모드와 알림을 지원합니다.",
      eyebrow: "가이드 · 자동화",
      h1: "AI 코딩 에이전트가 알아서 작업하도록 예약하기.",
      lead: "매일 밤 의존성 업데이트, 매주 감사, 빌드가 실패할 때마다 수정. 에이전트에게 맡기고 다음 날 아침 스레드에서 결과를 읽으세요.",
      citable: "Claude Code, Codex 등 코딩 에이전트를 예약 실행하려면 Noyau 자동화를 사용하세요. 에이전트에게 반복 프롬프트를 예약하거나, 웹훅으로 프롬프트를 트리거하거나, 결과물을 낼 때까지 주기적으로 진행하는 미션을 맡길 수 있습니다. 승인 모드로 묻지 않고 할 수 있는 일을 정하며, 에이전트가 도움이 필요하거나 작업을 마치면 알림을 받습니다. 에이전트는 내 컴퓨터에서 실행되므로 해당 시간에 컴퓨터가 켜져 있어야 합니다.",
      stepsTitle: "설정 방법",
      steps: [
        ["프로젝트와 엔진 고르기", "에이전트가 작업할 위치와 Claude Code, Codex 또는 다른 엔진 중 무엇으로 실행할지 선택합니다."],
        [
          "프롬프트 예약 또는 미션 설정하기",
          "반복 프롬프트(매일 밤, 매주 월요일 등), 웹훅 트리거, 또는 에이전트가 주기적으로 추구할 목표를 담은 미션을 만듭니다.",
        ],
        [
          "혼자 할 수 있는 일 정하기",
          "네 가지 승인 모드 중 하나를 고르세요. 범위를 벗어나는 작업은 에이전트가 먼저 묻고, 알림에서 바로 답할 수 있습니다.",
        ],
      ],
      faq: [
        [
          "Claude Code를 cron으로 예약 실행할 수 있나요?",
          "Claude Code에는 자체 스케줄러가 없습니다. `claude -p`를 실행하는 cron 작업도 동작은 하지만 로그만 남습니다. Noyau는 읽고 이어서 작업할 수 있는 실제 에이전트 스레드에 프롬프트를 예약하며, 승인과 알림도 지원합니다.",
        ],
        [
          "컴퓨터를 계속 켜 둬야 하나요?",
          "네. 에이전트는 내 컴퓨터에서 실행되므로 데스크톱, 홈 서버, VPS처럼 해당 시간에 켜져 있는 머신에서 예약하세요.",
        ],
      ],
      links: [
        ["feature-agents", "미션과 자동화"],
        ["feature-phone", "알림"],
        ["doc-api", "웹훅과 API"],
      ],
    },
    secrets: {
      title: "채팅에 붙여 넣지 않고 AI 코딩 에이전트에게 API 키를 전달하는 방법 · Noyau",
      description: "Claude Code나 Codex가 API 키나 토큰을 요청하면 대화 대신 내 컴퓨터의 비공개 파일에 저장해, 채팅 기록에 남지 않게 하세요.",
      eyebrow: "가이드 · 비밀 정보",
      h1: "채팅에 붙여 넣지 않고 에이전트에게 API 키 전달하기.",
      lead: "프롬프트에 붙여 넣은 키는 대화 기록, 트랜스크립트 파일, 때로는 커밋에까지 남습니다.",
      citable: "Noyau에서 실행 중인 코딩 에이전트가 API 키나 토큰을 요청하면, Noyau는 대화에 붙여 넣게 하는 대신 \"비밀 정보 요청\" 카드를 보여 줍니다. 값은 내 사용자만 읽을 수 있는(권한 0600) 내 컴퓨터의 비공개 파일에 기록되고, 에이전트는 절대 표시하지 말라는 지시와 함께 파일 경로만 받으므로 키가 채팅 기록에 남지 않습니다. 오래된 키 파일은 24시간 후 삭제되며, 거부한 요청은 다시 나타나지 않습니다.",
      stepsTitle: "진행 과정",
      steps: [
        ["에이전트가 키를 요청", "Noyau가 에이전트 답변에서 요청을 인식하고 \"안전하게 저장\"과 \"거부\" 버튼이 있는 카드를 보여 줍니다."],
        ["카드에 키 입력", "키는 메시지 입력창이나 스레드를 거치지 않고 서버의 0600 비공개 파일로 바로 저장됩니다."],
        ["에이전트가 파일에서 읽기", "에이전트는 파일 경로를 받아, 키를 출력하지 않고 명령에서 사용합니다."],
      ],
      faq: [
        [
          "Claude Code나 Codex에 API 키를 붙여 넣어도 안전한가요?",
          "동작은 하지만, 키가 대화 기록과 트랜스크립트 파일에 남게 됩니다. Noyau의 비밀 정보 카드는 키를 비공개 파일에 보관하고 에이전트에게는 경로만 전달합니다.",
        ],
        [
          "키를 주고 싶지 않으면 어떻게 하나요?",
          "거부를 누르세요. 카드가 사라지며, 터미널 보기로 전환하거나 페이지를 새로 고쳐도 다시 나타나지 않습니다.",
        ],
      ],
      links: [
        ["feature-security", "보안"],
        ["feature-agents", "에이전트"],
        ["download", "Noyau 설치"],
      ],
    },
    gateway: {
      title: "OpenAI 호환 API로 로컬 Ollama 모델을 팀과 공유하는 방법 · Noyau",
      description: "Ollama, vLLM, LiteLLM, LM Studio 모델을 하나의 OpenAI 호환 /v1 엔드포인트로 팀원과 도구에 제공하세요. 개인 키, 모델 규칙, 사람별 한도를 지원합니다.",
      eyebrow: "가이드 · 모델 게이트웨이",
      h1: "하나의 API로 로컬 모델을 팀과 공유하기.",
      lead: "Ollama 포트를 네트워크에 열면 키도 한도도 없이 모두가 모든 것에 접근하게 됩니다.",
      citable: "Ollama, vLLM, LiteLLM, LM Studio 모델을 직접 노출하지 않고 팀원과 도구가 쓰게 하려면 그 앞에 Noyau의 모델 게이트웨이를 두세요. 게이트웨이는 OpenAI 호환 `/v1`과 Anthropic `/v1/messages` 엔드포인트를 제공하고, 사람마다 자신의 `ny_` 키를 발급하며, 역할별 모델 규칙과 요청 수 및 토큰 한도를 적용합니다. 그러면 OpenCode, Continue, Cline, Aider 같은 도구나 직접 만든 스크립트가 그 키로 Noyau 주소를 사용합니다.",
      stepsTitle: "설정 방법",
      steps: [
        [
          "모델 서버 연결하기",
          "관리 화면에서 Noyau가 관리하는 Ollama를 쓰거나, 기존 vLLM, LiteLLM, LM Studio 엔드포인트를 추가합니다.",
        ],
        ["사람이나 도구마다 키 만들기", "각 `ny_` 키는 멤버에게 속하며, 사용할 수 있는 모델과 요청 수 및 토큰 한도가 지정됩니다."],
        [
          "도구가 Noyau를 가리키게 하기",
          "Noyau 주소 뒤에 `/v1`을 붙여 OpenAI base URL로 사용하고(Anthropic 클라이언트는 `/v1/messages`), `ny_` 키를 입력합니다.",
        ],
      ],
      faq: [
        [
          "11434 포트를 열지 않고 팀에게 Ollama 접근 권한을 주려면 어떻게 하나요?",
          "Ollama는 localhost에 두고 Noyau 게이트웨이가 대신 응답하게 하세요. 멤버는 HTTPS를 통해 개인 `ny_` 키로 인증하며, 언제든 키를 폐기하거나 사용할 수 있는 모델을 제한할 수 있습니다.",
        ],
        [
          "Noyau 게이트웨이는 어떤 도구에서 쓸 수 있나요?",
          "OpenAI 호환 base URL과 API 키를 받는 도구라면 무엇이든 됩니다. OpenCode, Continue, Cline, Aider, 공식 OpenAI SDK 등이 있으며, Anthropic Messages 클라이언트는 `/v1/messages`로 사용할 수 있습니다.",
        ],
      ],
      links: [
        ["feature-gateway", "모델 게이트웨이"],
        ["doc-gateway", "게이트웨이 문서"],
        ["usecase-team", "팀 서버"],
      ],
    },
    subscription: {
      title: "웹 인터페이스에서 Claude Pro/Max 또는 ChatGPT 플랜을 사용하는 방법 · Noyau",
      description: "토큰당 과금되는 API 키 대신, 이미 결제 중인 Claude나 ChatGPT 구독을 Claude Code와 Codex를 통해 웹, 데스크톱, 휴대폰 인터페이스에서 사용하세요.",
      eyebrow: "가이드 · 구독",
      h1: "웹 인터페이스에서 Claude 또는 ChatGPT 플랜 사용하기.",
      lead: "대부분의 셀프호스팅 AI 웹 인터페이스는 토큰당 과금되는 API 키가 필요합니다. 코딩 플랜은 공식 커맨드라인 도구를 통해 작동합니다.",
      citable: "Claude Pro와 Max 플랜은 Claude Code에서, ChatGPT 플랜은 Codex에서 API 키가 아닌 각 벤더의 공식 로그인으로 작동합니다. Noyau는 이 공식 CLI를 내 컴퓨터에서 실행하고 웹, 데스크톱, 휴대폰 인터페이스를 제공하므로, 이미 결제 중인 플랜을 그대로 쓰면서 실시간 5시간 및 주간 할당량을 추적하고, 계정이 여러 개라면 엔진마다 여러 계정을 쓸 수 있습니다. 사용 중인 플랜의 프로바이더 약관을 확인하세요.",
      stepsTitle: "설정 방법",
      steps: [
        ["Noyau 설치하기", "Linux, macOS, Windows(WSL2)에서 명령어 하나면 됩니다. Noyau가 Claude Code, Codex 등 엔진을 대신 설치해 줄 수 있습니다."],
        [
          "플랜으로 로그인하기",
          "Noyau에서 엔진의 공식 로그인을 엽니다(Claude Code는 Claude 계정, Codex는 ChatGPT 계정). API 키는 필요 없습니다.",
        ],
        ["어떤 화면에서든 작업하기", "브라우저, 데스크톱 앱 또는 휴대폰에서 에이전트를 시작하세요. Noyau가 계정마다 남은 할당량을 보여 줍니다."],
      ],
      faq: [
        [
          "API 크레딧을 결제하지 않고 Claude Max 구독을 웹 UI에서 쓸 수 있나요?",
          "Open WebUI나 LibreChat 같은 채팅 인터페이스는 토큰당 과금되는 모델 API를 호출합니다. Noyau는 Claude 플랜으로 로그인한 공식 Claude Code CLI를 구동하고 이를 웹 인터페이스로 보여 주며, 요청은 여전히 Claude Code 자체를 거칩니다.",
        ],
        [
          "Noyau가 내 로그인 정보를 보거나 저장하나요?",
          "각 엔진은 공식 절차로 로그인하고 자격 증명을 내 컴퓨터에 보관합니다. Noyau는 같은 컴퓨터에서 실행되며, 클라우드 계정도 텔레메트리도 없습니다.",
        ],
      ],
      links: [
        ["feature-accounts", "계정과 할당량"],
        ["usecase-limits", "한도에서도 작업 이어 가기"],
        ["download", "Noyau 설치"],
      ],
    },
    phone: {
      title: "휴대폰에서 Claude Code, Codex, Gemini CLI 제어하기 · Noyau",
      description: "Noyau, QR 코드 페어링, 패스키, WireGuard 또는 Tailscale로 iPhone이나 Android에서 Claude Code, Codex, Gemini CLI를 모니터링하고, 승인하고, 제어하는 방법.",
      eyebrow: "활용 사례 · 모바일 제어",
      h1: "휴대폰에서 Claude Code와 Codex 제어하기.",
      lead: "에이전트는 워크스테이션이나 홈 서버의 tmux에서 계속 실행하고, 휴대폰 키보드로 SSH와 씨름할 필요 없이 어디서든 응답하세요.",
      citable: "휴대폰에서 Claude Code, Codex, Gemini CLI를 제어하려면 Linux, macOS 또는 Windows(WSL2) 머신에 Noyau를 설치하고, `noyau qr`이 보여 주는 QR 코드를 스캔한 뒤, 웹 앱을 홈 화면에 추가하고(또는 출시 예정인 iOS/Android 앱을 사용하고), WireGuard, Tailscale 또는 Cloudflare Tunnel로 원격 접속하세요.",
      stepsTitle: "세 단계로 작동하는 방식",
      steps: [
        [
          "내 컴퓨터에서 Noyau 실행하기",
          "명령어 하나로 Noyau를 백그라운드 서비스로 설치하고, 에이전트 CLI를 영구 tmux 세션 안에서 실행합니다.",
        ],
        [
          "QR 코드로 휴대폰 페어링하기",
          "`noyau qr`을 실행하고 Safari나 Chrome에서 링크를 연 뒤 홈 화면에 추가하고, 패스키를 통해 Face ID나 지문으로 잠금을 해제합니다.",
        ],
        [
          "이동 중에 승인하고, 답하고, 전환하기",
          "에이전트에 입력이 필요하거나 할당량에 걸리면 푸시 알림을 받고, 승인 카드에 한 번의 탭으로 답하며, 어디서든 git diff를 확인합니다.",
        ],
      ],
      faq: [
        [
          "휴대폰에서 Claude Code와 Codex를 제어할 수 있는 인터페이스가 있나요?",
          "Noyau는 모바일 우선 웹 앱(PWA)을 제공하며, 지금 바로 설치해 내 컴퓨터에 직접 연결할 수 있습니다. iOS와 Android 스토어 앱도 곧 출시됩니다. 원시 SSH 터미널과 달리 Noyau는 도구 호출, git diff, 한 번의 탭으로 처리하는 승인 카드를 터치스크린에 맞게 보여 줍니다.",
        ],
        [
          "집 공유기의 포트를 열어야 하나요?",
          "아니요. Noyau 설정 가이드는 WireGuard, Tailscale, Cloudflare Tunnel을 지원하므로, 공용 포트를 열지 않고도 안전하게 에이전트에 접속할 수 있습니다.",
        ],
      ],
      links: [
        ["mobile", "모바일 앱 및 PWA 가이드"],
        ["download", "Noyau 설치"],
        ["doc-remote-access", "원격 접속 문서"],
      ],
    },
    quota: {
      title: "AI 코딩 엔진이 바뀌어도 에이전트를 따라가는 메모리 · Noyau",
      description: "모든 것을 다시 설명하지 않고 에이전트를 Claude Code, Codex, Antigravity 사이에서 옮기세요. 메모리는 Noyau에 있고 다음 엔진이 이를 다시 읽어 들입니다.",
      eyebrow: "활용 사례 · 공유 메모리",
      h1: "엔진이 바뀌어도 메모리는 에이전트를 따라갑니다.",
      lead: "작업 도중 엔진을 바꿔도 결정 사항, 제약 조건, 다음 단계를 잃지 않습니다.",
      citable: "Noyau의 각 에이전트는 특정 CLI 바깥인 Noyau에 하나의 영구 메모리를 둡니다. 결정 사항, 제약 조건, 현재 상태, 다음 단계가 담깁니다. 에이전트가 Claude Code, Codex, Antigravity 사이에서 인계될 때 다음 엔진은 이어서 작업하기 전에 그 메모리를 다시 읽어 들이며, 같은 워크스페이스에서는 25개 이상의 다른 CLI 엔진이 나란히 실행됩니다.",
      stepsTitle: "공유 메모리의 작동 방식",
      steps: [
        [
          "에이전트마다 하나의 메모리",
          "각 에이전트는 오래 유지할 노트(결정 사항, 제약 조건, 현재 상태, 다음 단계)를 Git 바깥인 Noyau에 기록과 함께 저장합니다.",
        ],
        ["에이전트 메뉴에서 엔진 변경하기", "같은 에이전트 정체성에 다른 엔진을 고르면, 스레드에 변경 내역이 표시됩니다."],
        [
          "다음 엔진이 메모리를 다시 읽기",
          "Codex, Claude Code 또는 Antigravity가 먼저 공유 메모리를 읽으므로, 이전 엔진이 멈춘 지점부터 이어서 작업합니다.",
        ],
      ],
      faq: [
        [
          "에이전트를 Claude Code에서 Codex로 옮길 때 맥락을 어떻게 유지하나요?",
          "Noyau에서는 에이전트의 장기 메모리와 대화 스레드가 단일 CLI 프로세스 안이 아니라 Noyau에 있습니다. 엔진을 바꾸면 Noyau가 새 엔진에게 이어서 작업하기 전에 그 메모리를 다시 읽으라고 지시합니다.",
        ],
        [
          "Noyau에서 같은 엔진의 계정을 여러 개 쓸 수도 있나요?",
          "네, 선택 사항입니다. 엔진마다 여러 계정을 연결하고, 한도에 도달했을 때 에이전트가 다른 계정으로 옮겨 갈지를 프로필별로 정할 수 있습니다. 먼저 프로바이더 약관을 확인하세요.",
        ],
      ],
      links: [
        ["feature-accounts", "공유 메모리 기능"],
        ["doc-agent-memory", "에이전트 메모리 문서"],
        ["doc-agent-identities", "에이전트 정체성 문서"],
      ],
    },
    team: {
      title: "Linux 샌드박스를 갖춘 팀용 셀프호스팅 AI 코딩 에이전트 서버 · Noyau",
      description: "팀이나 가족을 위한 셀프호스팅 Noyau 서버 하나를 운영하세요. 멤버별 권한, Linux bwrap 샌드박스, 감사 로그, 공유 노트/작업, /v1 Ollama 게이트웨이.",
      eyebrow: "활용 사례 · 셀프호스팅 팀",
      h1: "팀 전체를 위한 셀프호스팅 에이전트 서버 하나.",
      lead: "컴퓨팅 자원, 로컬 모델, 프로젝트 브리프, 결과물을 Linux 서버 한 대에서 공유하면서도 각 멤버의 자격 증명과 워크스페이스는 격리합니다.",
      citable: "Noyau는 Linux 서버를 멀티유저 AI 코딩 워크스페이스로 바꿔 줍니다. 각 멤버는 자신의 로그인, 세분화된 권한, 호스트 SSH 키와 다른 프로젝트로부터 격리된 bwrap 샌드박스 에이전트를 받으며, 변경 불가능한 감사 로그와 OpenAI 호환 /v1 모델 게이트웨이가 이를 뒷받침합니다.",
      stepsTitle: "서버 한 대로 팀이 얻는 것",
      steps: [
        [
          "멤버별 Linux bwrap 샌드박스",
          "멤버의 에이전트와 터미널은 root 권한 없이 bubblewrap(bwrap) 안에서 실행되며, 자신의 작업 디렉터리와 홈 폴더만 볼 수 있습니다.",
        ],
        [
          "세분화된 권한과 감사 로그",
          "새 멤버는 민감한 권한 없이 시작합니다. 관리자가 에이전트, 터미널, 전체 접근, 에이전트 간 권한을 개별적으로 부여하고, 모든 계정 활동을 감사 로그에서 검토합니다.",
        ],
        [
          "공유 /v1 모델 게이트웨이",
          "Ollama, vLLM, LiteLLM 또는 LM Studio를 /v1/chat/completions와 /v1/messages 뒤에 두고, 사용자별 ny_ 키, 모델 허용 목록, 일일 토큰 상한으로 제공합니다.",
        ],
      ],
      faq: [
        [
          "공유 Linux 서버에서 Noyau는 팀원들의 에이전트를 어떻게 격리하나요?",
          "사용자 네임스페이스를 지원하는 Linux에서 Noyau는 멤버의 에이전트와 터미널을 격리된 홈 디렉터리와 작업 폴더를 가진 bubblewrap(bwrap) 안에서 실행해, 호스트 SSH 키, Noyau 서버 데이터, 관련 없는 프로젝트에 접근하지 못하게 합니다.",
        ],
        [
          "Continue, Cline, Aider 같은 외부 도구도 Noyau 모델 게이트웨이를 쓸 수 있나요?",
          "네. Noyau는 사용자별 ny_ 키와 요청 수/토큰 규칙을 적용한 OpenAI 호환 /v1 엔드포인트와 Anthropic /v1/messages를 제공합니다.",
        ],
      ],
      links: [
        ["feature-team", "팀 및 샌드박스 기능"],
        ["feature-gateway", "모델 게이트웨이 및 API"],
        ["doc-securite-multi-utilisateurs", "멀티유저 보안 문서"],
      ],
    },
    tailscale: {
      title: "Tailscale로 iPhone이나 Android에서 Claude Code 사용하기 · Noyau",
      description: "단계별 가이드: Noyau를 사용해 포트를 열지 않고 정식 HTTPS 인증서로, Tailscale을 통해 휴대폰에서 Claude Code, Codex 등 에이전트에 접속하세요.",
      eyebrow: "가이드 · Tailscale",
      h1: "Tailscale로 휴대폰에서 Claude Code 사용하기.",
      lead: "에이전트는 내 컴퓨터에 두고, 공유기 포트를 열지 않고 tailnet을 통해 어디서든 접속하세요.",
      citable: "Tailscale로 iPhone이나 Android 휴대폰에서 Claude Code를 사용하려면, Claude Code가 실행되는 머신에 Noyau를 설치하고, `sudo tailscale up`을 실행한 뒤, Tailscale 콘솔에서 HTTPS 인증서를 켜고, `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`을 실행한 다음, 같은 tailnet에 로그인한 휴대폰으로 `noyau qr`을 스캔하세요. Noyau가 https://<machine>.<tailnet>.ts.net 주소를 감지해 QR 코드에 넣어 줍니다.",
      stepsTitle: "세 단계로 설정하기",
      steps: [
        [
          "머신에 Noyau와 Tailscale 설치하기",
          "명령어 하나로 Noyau를 설치한 다음 Tailscale을 설치하고 `sudo tailscale up`을 실행합니다. 휴대폰에도 Tailscale 앱을 설치하고 같은 tailnet에 로그인합니다.",
        ],
        [
          "정식 인증서로 Noyau 제공하기",
          "Tailscale 콘솔에서 DNS > HTTPS Certificates를 켠 뒤 `sudo tailscale serve --bg https+insecure://127.0.0.1:4243`을 실행합니다. Tailscale이 TLS로 Noyau에 중계하므로 보안 쿠키와 WebSocket이 그대로 작동합니다.",
        ],
        [
          "`noyau qr`로 휴대폰 페어링하기",
          "`noyau qr`을 실행하고 스캔하면 코드가 .ts.net 주소를 가리킵니다. 웹 앱을 홈 화면에 추가하고 Face ID나 지문으로 잠금을 해제하세요.",
        ],
      ],
      faq: [
        [
          "Tailscale을 쓰려면 공유기 포트를 열어야 하나요?",
          "아니요. Tailscale은 포트 포워딩 없이 기기들을 연결하며, Noyau에는 내 tailnet에 속한 기기만 접속할 수 있습니다.",
        ],
        [
          "`tailscale serve` 없이 Tailscale을 쓸 수 있나요?",
          "네. https://100.x.y.z:4243(머신의 tailnet 주소)을 열고 Noyau의 로컬 인증서를 한 번 수락하거나, 휴대폰에 /noyau-ca.cer를 설치하면 됩니다. `tailscale serve`는 정식 인증서로 이 단계를 생략하게 해 줄 뿐입니다.",
        ],
      ],
      links: [
        ["doc-remote-access", "원격 접속 문서"],
        ["mobile", "모바일 앱 및 PWA"],
        ["usecase-phone", "휴대폰에서 에이전트 제어하기"],
      ],
    },
    sso: {
      title: "Authentik 또는 Keycloak(OIDC)으로 AI 에이전트 서버에 SSO 적용하기 · Noyau",
      description: "팀이 Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID 또는 모든 OpenID Connect 프로바이더로 셀프호스팅 Noyau에 로그인하게 하세요. PKCE와 계정 생성 통제를 지원합니다.",
      eyebrow: "가이드 · OIDC SSO",
      h1: "Authentik, Keycloak 등 모든 OIDC 프로바이더로 팀 로그인.",
      lead: "팀은 이미 운영 중인 ID 프로바이더로 에이전트 서버에 로그인하고, 누가 계정을 받을지는 관리자가 정합니다.",
      citable: "Noyau는 표준 OpenID Connect 1.0 싱글 사인온을 지원합니다(PKCE S256을 적용한 Authorization Code, 프로바이더의 JWKS 키로 토큰 검증). 관리자는 관리 화면에서 Issuer URL, 클라이언트 ID, 선택 사항인 클라이언트 시크릿을 입력하고, 프로바이더에 https://<your-noyau>/api/auth/oidc/callback을 등록한 뒤, 새 사용자를 처리하는 방식을 고릅니다. 기존 계정만 허용, 관리자 승인 대기 계정 생성, 또는 안전한 기본값을 가진 활성 멤버 생성 중에서 선택할 수 있으며, 선택적으로 이메일 도메인을 제한할 수 있습니다.",
      stepsTitle: "세 단계로 설정하기",
      steps: [
        [
          "ID 프로바이더에서 클라이언트 만들기",
          "Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID 또는 GitLab에서 리디렉션 URI가 https://<your-noyau>/api/auth/oidc/callback인 OpenID Connect 클라이언트를 만듭니다.",
        ],
        [
          "Noyau 관리 화면에서 SSO 설정하기",
          "Issuer URL, 클라이언트 ID, 클라이언트 시크릿(공개 PKCE 클라이언트라면 선택 사항)을 입력하고, 디스커버리 테스트를 눌러 서명 키를 불러온 뒤 SSO를 활성화합니다. 로그인 화면에 “…(으)로 계속” 버튼이 표시됩니다.",
        ],
        [
          "계정을 받을 사람 정하기",
          "기존 계정을 이메일로만 연결하거나, 관리자 승인 대기 계정을 만들거나, 안전한 기본값을 가진 활성 멤버를 만들 수 있으며, 선택적으로 이메일 도메인을 제한할 수 있습니다. 멤버에게는 Noyau의 멤버별 권한, 감사 로그, Linux 샌드박스가 그대로 적용됩니다.",
        ],
      ],
      faq: [
        [
          "Noyau SSO와 호환되는 ID 프로바이더는 무엇인가요?",
          "디스커버리 문서를 제공하는 모든 OpenID Connect 1.0 프로바이더가 가능합니다. Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID, GitLab 등이 있습니다.",
        ],
        [
          "SSO로 들어온 새 사용자가 바로 에이전트를 쓸 수 있나요?",
          "아니요. 기본적으로 기존 계정만 로그인할 수 있습니다. SSO로 생성된 계정은 안전한 기본값으로 시작하며, 관리자가 에이전트, 터미널, 전체 접근 권한을 하나씩 부여합니다.",
        ],
      ],
      links: [
        ["feature-team", "팀 및 샌드박스 기능"],
        ["doc-securite-multi-utilisateurs", "멀티유저 보안 문서"],
        ["usecase-team", "셀프호스팅 팀 서버"],
      ],
    },
    limits: {
      title: "5시간 또는 주간 한도에 걸려도 Claude Code와 Codex 작업 이어 가기 · Noyau",
      description: "Claude Code나 Codex가 5시간 또는 주간 사용 한도에 도달하면 Noyau가 에이전트를 내 다른 계정이나 다른 엔진으로 옮기고 중단된 작업을 재개합니다. 작동 방식과 설정 방법을 알아보세요.",
      eyebrow: "가이드 · 사용 한도",
      h1: "사용 한도에 걸려도 에이전트 작업 이어 가기.",
      lead: "5시간 창이 끝났다고 긴 작업이 새벽 3시에 멈춰서는 안 됩니다. Noyau는 할당량을 지켜보다가 여유가 남은 계정이나 엔진에 에이전트를 넘깁니다.",
      citable: "Noyau는 각 Claude 계정의 5시간 및 7일 할당량과 각 Codex 계정의 요청 한도를 읽습니다. 대기 중인 에이전트의 할당량이 0이 되거나 CLI가 한도 화면을 표시하면, Noyau는 할당량이 새로 갱신되어 남아 있는 내 다른 계정에서 같은 스레드를 다시 시작하고, 에이전트에게 중단된 작업을 재개하라는 메시지를 보냅니다. 턴이 진행 중일 때는 절대 전환하지 않으며, 할당량을 알 수 없는 계정은 고르지 않습니다. 선택 모드를 켜면 기록 인계와 함께 다른 엔진(Claude Code, Codex 또는 Antigravity)으로 넘어갈 수도 있습니다.",
      stepsTitle: "세 단계로 설정하기",
      steps: [
        [
          "계정 추가하기",
          "설정 > 계정 및 엔진에서 Claude 또는 Codex 계정을 추가합니다. Noyau가 공식 로그인(`claude auth login` 또는 `codex login --device-auth`)을 열어 링크와 코드를 보여 줍니다. Noyau에 비밀번호를 입력할 일은 없습니다.",
        ],
        [
          "한도 도달 시 동작 정하기",
          "끄기, 다른 계정(기본값), 다른 계정 또는 엔진 중에서 고릅니다. 엔진 전환은 한도 도달 후 3분을 기다리며, 같은 엔진에 준비된 계정이 없을 때만 작동합니다.",
        ],
        [
          "알아서 돌아가게 두기",
          "에이전트가 한도에 걸리면 스레드에 표시가 남고, 알림을 받으며, 에이전트는 새 계정에서 작업을 재개합니다. Claude 에이전트 하나에 대해서만 전환을 끌 수도 있습니다.",
        ],
      ],
      faq: [
        [
          "Noyau는 한도에 도달하기 전에 전환하나요?",
          "아니요. 할당량이 0이 되거나 CLI가 한도 화면을 표시할 때 전환하며, 턴 도중이나 질문, 서브에이전트, 인계가 대기 중일 때는 절대 전환하지 않습니다.",
        ],
        [
          "여러 계정을 번갈아 쓰는 것이 Anthropic이나 OpenAI 약관상 허용되나요?",
          "사용 중인 플랜의 프로바이더 약관을 확인하세요. Noyau는 전환을 켤 때 이 경고를 보여 줍니다. 다른 엔진으로의 전환은 내가 가진 다른 구독을 사용하며, 전환 기능을 완전히 끈 채로 둘 수도 있습니다.",
        ],
      ],
      links: [
        ["feature-accounts", "계정 및 메모리 기능"],
        ["usecase-quota", "엔진이 바뀌어도 에이전트를 따라가는 메모리"],
        ["compare-coding-agents", "코딩 에이전트 CLI 비교"],
      ],
    },
  },
};
