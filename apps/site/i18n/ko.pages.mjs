// SPDX-License-Identifier: AGPL-3.0-only
// Korean copy of the plugins and contact pages, translated from their English blocks.
export default {
  plugins: {
    nav: "플러그인",
    title: "플러그인 · Noyau",
    description: "서명된 커뮤니티 플러그인으로 Noyau를 확장하세요. Ed25519로 검증된 카탈로그, 고정된 Git 커밋, 명시적 권한, 공개된 TypeScript/JS SDK를 제공합니다.",
    eyebrow: "플러그인 생태계",
    h1: "서명된 커뮤니티 플러그인으로 Noyau 확장.",
    lead: "사용자 정의 패널, 프로젝트 탭, 에이전트 도구, 워크플로 훅, 외부 연동을 추가하세요. 설치 전에 Ed25519 서명과 명시적 권한을 모두 확인합니다.",
    ctaPrimary: "플러그인 만들기",
    ctaSecondary: "GitHub에서 레지스트리 보기",
    trustTitle: "보안을 최우선으로 설계",
    trust: [
      ["Ed25519 서명 인덱스", "Noyau는 플러그인을 보여 주기 전에 내장 공개 키로 index.json.sig를 검증합니다."],
      ["변경 불가능한 고정 커밋", "모든 버전은 40자 커밋 해시를 가리킵니다. 계속 바뀌는 브랜치는 쓰지 않습니다."],
      ["명시적 권한", "노트, 파일, 네트워크 호스트, 도구 권한을 noyau-plugin.json에 선언하고 설치 전에 보여 줍니다."],
      ["소스 전용, 감사 가능", "불투명한 바이너리나 압축된 코드가 없습니다. 모든 파일은 CI에서 검사한 읽을 수 있는 소스 코드입니다."],
    ],
    catalogTitle: "플러그인으로 추가할 수 있는 것",
    catalogLead: "관리 › 플러그인 › 설치 › Noyau 카탈로그에서 설치하거나, Git 저장소에서 바로 설치하세요.",
    buildTitle: "3단계로 플러그인 게시",
    buildLead: "공식 예제에서 시작해 로컬에서 검증하고, 서명된 카탈로그에 pull request를 여세요.",
    steps: [
      [
        "뼈대 만들기와 검증",
        "examples/plugins/hello에서 시작해 noyau-plugin.json에 권한을 선언하고 npx noyau-plugin validate를 실행하세요.",
      ],
      ["Noyau에서 직접 테스트", "관리 › 플러그인 › 설치 › Git에서 내 Git 저장소를 바로 설치해 내 머신에서 테스트하세요."],
      [
        "서명된 카탈로그에 게시",
        "고정된 40자 커밋 해시로 getnoyau/noyau-plugins에 PR을 여세요. CI가 자동으로 검증하고 인덱스에 서명합니다.",
      ],
    ],
    cmd: "npx noyau-plugin validate",
  },
  contact: {
    title: "문의하기 · Noyau",
    description: "Enterprise 라이선스, OIDC SSO 배포, 지원 계약, 화이트 라벨, Noyau Connect 대기자 명단에 대해 Noyau 팀에 문의하세요.",
    eyebrow: "문의",
    h1: "Noyau 팀과 이야기하세요.",
    lead: "Enterprise 라이선스, OIDC SSO와 샌드박스 팀 배포, SLA 지원, Noyau Connect 대기자 명단까지. 저희가 직접 답변드립니다.",
    whyTitle: "팀이 Noyau Enterprise를 선택하는 이유",
    why: [
      ["표준 OIDC SSO와 패스키", "Authentik, Keycloak, Okta, Microsoft Entra ID, Google Workspace에 별도 작업 없이 연결됩니다."],
      ["Linux bwrap 샌드박스와 감사 로그", "자체 Linux 서버에서 멤버별 에이전트를 격리하고, 변경할 수 없는 관리자 감사 로그를 남깁니다."],
      [
        "클라우드 종속 없음, 좌석당 추가 요금 없음",
        "내 인프라에 셀프 호스팅하고, 이미 쓰는 Claude, Codex, Gemini 또는 로컬 Ollama 모델을 그대로 사용합니다.",
      ],
      ["상용 라이선스와 SLA 지원", "AGPL 네트워크 의무를 해제하고, 화이트 라벨 브랜딩과 엔지니어의 직접 지원을 받으세요."],
    ],
    form: {
      topic: "문의 주제",
      topics: [
        ["enterprise", "Enterprise (라이선스, SSO, 지원, 화이트 라벨)"],
        ["waitlist", "Noyau Connect 대기자 명단"],
        ["support", "기술 문의 / 배포"],
        ["other", "기타 문의"],
      ],
      name: "이름",
      email: "업무용 이메일",
      company: "회사 / 조직",
      teamSize: "팀 규모",
      teamSizes: ["1–5", "6–20", "21–100", "100+"],
      message: "무엇을 도와드릴까요?",
      placeholder: "팀, 사용 중인 ID 공급자(Okta, Entra, Keycloak…), 배포 목표를 알려 주세요.",
      submit: "메시지 보내기",
      sending: "보내는 중…",
      success: "메시지를 받았습니다. 곧 이메일로 답변드리겠습니다.",
    },
  },
};
