// SPDX-License-Identifier: AGPL-3.0-only
// Korean copy of the homepage and its live scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { eyebrow: "오픈 소스 · 셀프 호스팅 · 무료", title: "모든 AI 에이전트를 하나의 콕핏에서.", accent: "하나의 콕핏", lead: "Claude Code, Codex, Gemini 등 25개 이상의 엔진이 내 컴퓨터에서 나란히 일합니다. 진행 상황을 지켜보고, 중요한 것만 승인하고, 책상에서든 휴대폰에서든 배포하세요." },
    jobs: {
      kicker: "실무를 위한 도구", title: "첫 프롬프트부터", accent: "브랜치 머지까지.",
      lead: "개발자에게는 브랜치, 풀 리퀘스트, CI가 보입니다. 다른 팀원에게는 같은 진행 상황이 쉬운 말로 보입니다. 설정할 때 고른 프로필에 따라 정해집니다.",
      items: {
        board: ["보드", "카드마다 자기 브랜치를 압니다.", "에이전트가 일하는 동안 브랜치, 풀 리퀘스트, CI, 리뷰가 카드에 표시되고, 카드는 알아서 다음 단계로 이동합니다."],
        plans: ["플랜", "밤사이 맡겨 두세요.", "할 일을 설명하고 파트를 확인하면, 정해 둔 시간대 안에서 Noyau가 실행합니다."],
        review: ["리뷰", "다른 모델이 결과를 검토합니다.", "변경 사항이 나에게 오기 전에 다른 엔진이 리뷰하고, 고칠 점을 심각도순으로 정리합니다."],
        browser: ["미션 브라우저", "웹을 다루는 에이전트.", "에이전트가 실제 브라우저를 조작하는 모습을 지켜보세요. 페이지에 메모를 남기거나, 클릭 한 번으로 직접 조작할 수 있습니다."],
        multichat: ["멀티챗", "스레드 네 개, 화면 하나.", "여러 프로젝트의 에이전트를 나란히 지켜보고, 옆 창에는 노트, 보드, 캘린더를 띄워 둘 수 있습니다."],
        team: ["팀", "팀 전체를 위한 서버 하나.", "계정, SSO, 샌드박스를 모두 우리 하드웨어에서. 팀원마다 자기 에이전트를 쓰고, 키는 내가 쥐고 있습니다."],
      },
    },
    trust: {
      kicker: "온전히 내 것", title: "믿어 달라고 하지 않습니다.", accent: "직접 확인하세요.",
      items: [
        ["셀프 호스팅", "Noyau는 내 컴퓨터나 서버에서 실행됩니다. 코드, 프롬프트, 메모리는 절대 저희 서버를 거치지 않습니다."],
        ["오픈 소스", "AGPL-3.0. 설치하기 전에 모든 코드를 읽고, 포크하고, 감사할 수 있습니다."],
        ["서명 완료", "서명 및 공증을 마친 데스크톱 앱, 서명된 릴리스 태그, 서명되지 않은 것은 거부하는 설치 프로그램."],
        ["무료", "내 하드웨어에서는 모든 기능이 무료입니다. 유료 옵션은 VPN 없이 원격 접속하는 Noyau Connect 하나뿐입니다."],
      ],
    },
    compareCta: "전체 비교 보기",
  },
  scenes: {
    section: { kicker: "제품", title: "직접 보세요.", accent: "장면별로.", lead: "실제 인터페이스를 실시간으로 그린 화면입니다. 에이전트, 진행 상황, 그리고 내 결정을 기다리는 항목까지." },
    label: "장면별로 보는 Noyau", play: "재생", pause: "일시정지",
    tabs: [["cockpit", "콕핏"], ["models", "모든 엔진"], ["board", "Git 연동 보드"], ["plans", "야간 플랜"], ["multi", "멀티챗"], ["browser", "미션 브라우저"]],
    caps: {
      cockpit: ["모든 에이전트를 하나의 콕핏에서.", "가운데에는 스레드, 옆에는 플랜과 변경 사항."],
      models: ["스레드 도중에 엔진을 바꾸세요.", "다른 모델이나 엔진을 골라도 스레드의 기억은 그대로입니다."],
      board: ["보드가 코드를 따라갑니다.", "카드마다 브랜치, PR, CI, 다른 모델의 리뷰."],
      plans: ["오늘 밤 설명하고, 내일 아침 확인하세요.", "Noyau가 작업을 파트로 나누고 내가 자는 동안 실행합니다."],
      multi: ["창 네 개, 원하는 조합으로.", "서로 다른 프로젝트의 스레드와, 그 옆에 모듈 하나."],
      browser: ["에이전트가 실제 브라우저를 조작합니다.", "실시간으로 지켜보고, 메모를 남기고, 언제든 직접 조작하세요."],
    },
    you: "나", today: "오늘", message: "메시지", effort: "높음", agentsLabel: "에이전트",
    status: { working: "작업 중", waiting: "내 응답 대기", done: "완료" },
    agents: { checkout: "원탭 결제", e2e: "E2E 테스트", a11y: "접근성", billing: "Stripe 결제", api: "공개 API v2", articles: "출시 기사" },
    cockpit: { ask: "결제에 Apple Pay와 Google Pay를 추가해 줘. 카드는 대체 수단으로 남겨 두고.", reply: "세 가지 결제 수단을 PaymentSheet 하나로 묶고, 버튼은 플랫폼별 네이티브로 갑니다. 지금 테스트를 작성하고 있어요.", done: "완료했습니다. iPhone과 Pixel에서 다크 모드까지 테스트했어요.", overview: "개요", history: "기록", plan: "플랜", steps: ["결제 흐름 읽기", "공용 PaymentSheet 추가", "Apple Pay와 Google Pay 연결", "E2E 테스트 실행"], pending: "내 응답 대기", question: "늦은 취소에도 서비스 수수료를 환불할까요?", later: "나중에", answer: "답하기", answered: "답변함", changes: "변경 사항" },
    models: { progress: "연간 요금제는 완료했습니다. 일할 계산 크레딧 노트는 22건 중 14건을 처리했어요.", switchHint: "같은 스레드, 같은 기억. 다음 엔진이 이전 엔진이 멈춘 곳에서 이어 갑니다.", more: "추가 옵션", switched: "이제 Codex 사용 중", kept: "기억과 컨텍스트를 이어받았습니다", resume: "15번째 건부터 이어 갑니다. 요금제 변경 후 환불, 그다음 청구서입니다.", memory: "이어받음", notes: ["플랜과 열린 질문", "이 브랜치에서 수정한 파일", "프로젝트 교훈과 규칙"], hint: "모든 엔진이 같은 스레드와 같은 프로젝트 메모리를 읽습니다." },
    board: { board: "보드", list: "목록", missions: "미션", dev: "개발자", plain: "쉬운 말", cols: ["할 일", "진행 중", "리뷰 대기", "완료"], tags: ["a11y", "콘텐츠"], cards: ["Apple Pay와 Google Pay", "스크린 리더 점검", "출시 기사 초안", "API v2 페이지네이션", "연간 요금제", "PDF 청구서"], reviewing: "리뷰 중", approved: "승인됨", checking: "확인 중", ok: "문제없음", merged: "머지됨", shipped: "배포됨", plainWorking: "변경 작업 중", plainReady: "변경 준비 완료 · 검사 통과" },
    plans: { overnight: "야간", all: "모든 플랜", title: "공개 API v2, 처음부터 끝까지", running: "실행 중", window: "23:00 → 07:00", autonomous: "묻지 않고 실행", engines: "Claude와 Codex", parts: ["커서 페이지네이션", "속도 제한 헤더", "OpenAPI 레퍼런스", "SDK 예제", "변경 로그 항목"], status: { done: "완료", run: "진행 중", review: "리뷰 중", todo: "대기" }, pace: "오늘 밤 시간대", paceNote: "5개 파트 중 3개 완료", morning: "아침 요약이 준비됐습니다", morningNote: "4개 파트 완료, 1개 리뷰 필요" },
    multi: { layout: "레이아웃", addModule: "모듈", module: "보드", cardA: "OpenAPI 레퍼런스", cardB: "속도 제한", cells: [["결제 버튼을 다크 모드에 맞춰 줘", "이제 두 플랫폼 모두 네이티브 버튼이 시스템 테마를 따릅니다."], ["환불 안내 메일 초안 써 줘", "초안을 준비했습니다. 일할 계산 금액과 다음 결제일을 넣었어요."], ["릴리스 노트를 블로그 글로 바꿔 줘", ""]] },
    browser: { live: "실시간", drives: "에이전트가 조작 중", you: "내가 조작 중", mission: "미션", goal: "출시 페이지를 모바일에서 확인하고 깨지는 부분을 고치기.", steps: ["출시 페이지를 390 px로 열었음", "“무료 체험 시작” 클릭", "버튼이 첫 화면 아래에 있는 것을 발견", "요금표 위로 옮기는 중"], note: "버튼은 초록색 유지", takeOver: "직접 조작" },
    phone: { notif: "승인 필요: git merge", now: "방금", ask: "리뷰가 통과하면 원탭 결제를 머지해 줘.", review: "Codex 리뷰를 통과했습니다. 머지하기 전에 물어볼게요.", permission: "권한", request: "에이전트가 실행을 요청합니다:", allow: "허용", deny: "거부", allowed: "허용됨", merged: "머지 완료:" },
  },
};
