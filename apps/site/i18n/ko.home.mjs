// SPDX-License-Identifier: AGPL-3.0-only
// Korean copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "AI 에이전트를 위한 셀프 호스팅 워크스페이스.", accent: "셀프 호스팅 워크스페이스", lead: "Claude Code, Codex 등 25개 이상의 엔진을 내 머신에서." },
    demo: "데모 체험하기",
    platforms: { web: "휴대폰 웹 앱" },
    points: { engines: "쓰던 구독 그대로, 어떤 엔진이든.", review: "다른 모델이 결과를 검토합니다.", browser: "웹을 다루는 에이전트." },
    trust: ["오픈 소스", "셀프 호스팅", "텔레메트리 없음"],
    now: {
      computer: {
        title: "에이전트가 내 컴퓨터를 사람처럼 씁니다.",
        points: [
          "어떤 앱이든, 어떤 시스템 설정이든.",
          "감독 모드에서는 계획을 승인하고, 아니면 자율 모드로.",
          "마우스를 만지면 화면은 다시 내 것.",
          "캡차와 로그인은 휴대폰에서도 나에게 옵니다."
        ],
        note: "기본값은 꺼짐. Linux와 macOS 지원, Windows 기본 설치에서는 아직 사용할 수 없음.",
        cta: "컴퓨터 제어"
      },
      voice: {
        title: "Noyau에게 말하세요.",
        text: "페이지를 열고, 내 데이터로 답하고, 나머지는 에이전트를 제안합니다."
      },
      playbooks: {
        title: "스스로 확인하는 작업.",
        text: "플레이북은 모든 단계를 검증하고 충돌 후에도 이어 갑니다. 미션은 멈추지 않습니다."
      },
      plugins: {
        title: "Social 같은 플러그인.",
        text: "계정, 게시 캘린더, 감사, 트렌드를 플러그인 하나로."
      },
      soon: "영상 곧 공개"
    },
  },
  scenes: {
    label: "장면별로 보는 Noyau", play: "재생", pause: "일시정지", seek: "장면 위치", speed: "2배속",
    tabs: { merge: "한 화면", tasks: "작업", flows: "워크플로", away: "밤사이", quota: "할당량", handoff: "인계", notes: "노트", plugins: "플러그인", team: "팀", phone: "휴대폰" },
    caps: {
      merge: "모두를 한 화면에.",
      tasks: "티켓은 에이전트가 처리합니다.",
      flows: "목표를 정하면 단계가 이어집니다.",
      away: "자리를 비워도 계속 일합니다.",
      quota: "할당량 소진? 다음 계정으로.",
      handoff: "에이전트끼리 일을 넘깁니다.",
      notes: "Obsidian 노트를 양방향으로.",
      plugins: "필요한 것만 추가하세요.",
      team: "팀 전체가 하나의 Noyau로.",
      phone: "휴대폰에서도.",
    },
    says: {
      merge: ["열린 터미널 다섯 개.", "Noyau가 *하나로* 모읍니다.", "모두 *한 화면*에."],
      tasks: ["작업을 쓰세요.", "바로 *시작하세요*.", "브랜치, PR, 테스트가 *카드에*.", "다른 모델이 *오류를 찾습니다*."],
      flows: ["*목표*를 고르세요.", "*프로젝트*에 적용하세요.", "단계가 *이어집니다*.", "*마지막 결정*은 당신이."],
      away: ["*할 일*을 설명하세요.", "Noyau가 *나눕니다*.", "*밤새* 진행됩니다.", "아침에는 *보고서*."],
      quota: ["할당량 *소진*?", "*다음 계정*으로 넘어갑니다.", "기억은 *그대로*.", "할당량을 *실시간*으로."],
      handoff: ["*팀*을 만드세요.", "에이전트끼리 *대화합니다*.", "*모든 메시지*가 보입니다."],
      notes: ["*Obsidian*에서 쓰세요.", "노트가 *Noyau에* 도착합니다.", "*보관함*을 한 번만 연결하세요.", "*양방향* 동기화."],
      plugins: ["*더* 필요하세요?", "*플러그인*을 추가하세요.", "*바로* 켜집니다."],
      team: ["누군가 *가입합니다*.", "*권한*을 고르세요.", "승인하세요.", "팀 전체가 *하나의 Noyau*로."],
      phone: ["에이전트가 *답을 기다립니다*.", "*한 번*이면 충분합니다.", "작업은 *계속됩니다*.", "데스크톱도 *함께*."],
    },
  },
};
