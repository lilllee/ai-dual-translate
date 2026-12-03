// 기본 설정. 번역 서버 목록과 모델 선택은 팝업·설정 화면에서 바꾸며 저장소에 남는다 (lib/settings.js).
// 그 밖의 값은 여기서 바꾼 뒤 확장을 새로고침하면 반영된다.

export const CONFIG = {
  // 번역 서버 기본 목록 (모두 OpenAI 호환 chat/completions). 첫 서버의 첫 모델이 처음 선택된다.
  // 내 서버 주소(내부망 IP 등)는 여기 적지 말고 config.local.json 에 둔다 — 저장소에 올라가지 않는 파일이며,
  // 있으면 이 목록 대신 쓰인다 (config.local.example.json 참고). 설정 화면에서 고친 값은 브라우저에만 저장된다.
  servers: [
    {
      id: "local",
      name: "로컬 LLM (vLLM · Ollama 등)",
      baseUrl: "http://127.0.0.1:8000/v1",
      apiKey: "",
      body: { temperature: 0, max_tokens: 4096 }, // 요청 본문에 그대로 얹는 값
      models: [], // 서버가 꺼져 있어도 목록에 보일 모델
    },
    {
      id: "proxy",
      name: "구독 프록시 (ChatGPT)",
      baseUrl: "http://127.0.0.1:8317/v1", // CLIProxyAPI 기본 포트. 설치·로그인은 docs/PROXY.md
      apiKey: "", // 프록시 config.yaml 의 api-keys 에 적은 값
      body: {},
      models: [], // 프록시가 켜져 있으면 목록을 받아 온다
    },
  ],

  request: {
    requestTimeoutMs: 120000,
    retry: 1, // 연결 실패·5xx일 때 다시 시도할 횟수
    retryDelayMs: 500,
  },

  targetLanguage: { code: "ko", name: "Korean" },

  // 읽기 패널 (지금 보는 글 요약 · 분석)
  reader: {
    maxChars: 120000, // 본문이 이보다 길면 앞부분만 보낸다 (모델이 한 번에 읽을 수 있는 양에 맞춰 조절)
    minChars: 200, // 본문이 이보다 짧으면 "본문을 찾지 못했습니다"
    requestTimeoutMs: 300000, // 긴 글의 분석은 번역보다 오래 걸린다
  },

  // 한 번에 보내는 양과 속도
  batch: {
    maxBlocksPerRequest: 4,
    maxCharsPerRequest: 8000,
    maxConcurrentRequests: 2,
    intervalMs: 200, // 요청 시작 사이 간격
    debounceMs: 300, // 화면에 들어온 블록을 모으는 시간
  },

  // 무엇을 번역할지 ("본문만")
  rules: {
    minWords: 4, // 제목이 아닌 블록은 단어 4개 이상이거나
    minChars: 24, // 24자 이상일 때만 번역
    cjkMinChars: 8, // 띄어쓰기 없는 일본어·중국어 원문 기준
    targetScriptRatio: 0.5, // 글자의 절반 넘게 이미 한국어면 건너뜀
    rootMargin: "0% 0px 35% 0px", // 화면 아래로 이만큼 미리 번역
    minFrameWidth: 320, // 이보다 작은 프레임(광고·추적용)은 번역하지 않는다
    minFrameHeight: 240,
    maxUnclampHeight: 240, // 번역문이 잘릴 때 높이 제한을 풀어 줄 상자의 최대 높이(px). 줄 수 제한은 항상 푼다
  },
};
