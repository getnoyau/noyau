// SPDX-License-Identifier: AGPL-3.0-only
// Korean copy of the homepage and its scenes, translated from the `en` blocks of home-copy.mjs and scenes-copy.mjs.
export default {
  home: {
    hero: { title: "AI 에이전트를 위한 셀프 호스팅 워크스페이스.", accent: "셀프 호스팅 워크스페이스", lead: "Claude Code, Codex 등 25개 이상의 엔진을 내 머신에서." },
    demo: "데모 체험하기",
    platforms: { web: "휴대폰 웹 앱" },
    points: { engines: "쓰던 구독 그대로, 어떤 엔진이든.", review: "다른 모델이 결과를 검토합니다.", browser: "웹을 다루는 에이전트." },
    trust: ["오픈 소스", "셀프 호스팅", "텔레메트리 없음"],
  },
  scenes: {
    label: "장면별로 보는 Noyau", play: "재생", pause: "일시정지",
    caps: {
      merge: "모두를 한 화면에.",
      away: "자리를 비워도 계속 일합니다.",
      quota: "할당량 소진? 다음 계정으로.",
      handoff: "에이전트끼리 일을 넘깁니다.",
      phone: "휴대폰에서도.",
    },
    mergeLead: "모든 에이전트의 엔진, 할당량, 기다리는 일까지 한곳에. 책상에서도 휴대폰에서도 답하세요.",
    states: { working: "작업 중", waiting: "확인 필요", done: "완료" },
    chat: { ask: "결제에 Apple Pay를 추가해 줘.", did: "완료. 테스트 48개 통과.", ship: "배포해 줘.", shipped: "풀 리퀘스트 생성, CI 통과." },
    plan: ["청구서 내보내기", "테스트 작성", "코드 리뷰", "풀 리퀘스트 열기"],
    quota: { before: "테스트 14개 통과. 계속합니다.", note: "개인 계정 할당량 소진. 팀 계정으로 전환.", after: "같은 스레드, 같은 메모리로 이어갑니다.", accounts: ["개인", "팀"] },
    handoff: { ask: "문서 페이지가 올라갔어요. 테스트해 줄래요?", reply: "두 예제 모두 작동합니다." },
    phone: { ask: "결제 테스트를 실행할까요?", allow: "허용", deny: "거부", reply: "실행 중입니다." },
  },
};
