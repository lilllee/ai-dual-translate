// 기본 설정. 모델 서버 목록, 모델 선택, 번역할 언어는 팝업·설정 화면에서 바꾸며 브라우저에 남는다 (lib/settings.js).
// 그 밖의 값은 여기서 바꾼 뒤 확장을 새로고침하면 반영된다.

export const CONFIG = {
  // 모델 서버 기본 목록 (모두 OpenAI 호환 chat/completions). 첫 서버의 첫 모델이 처음 선택된다.
  // 내 서버 주소(내부망 IP 등)는 여기 적지 말고 config.local.json 에 둔다 — 저장소에 올라가지 않는 파일이며,
  // 있으면 이 목록 대신 쓰인다 (config.local.example.json 참고). 설정 화면에서 고친 값은 브라우저에만 저장된다.
  servers: [
    {
      id: "ollama",
      name: "Ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: "",
      body: { temperature: 0 }, // 요청 본문에 그대로 얹는 값
      models: [], // 서버가 꺼져 있어도 목록에 보일 모델
    },
    {
      id: "proxy",
      name: "ChatGPT proxy (CLIProxyAPI)",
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
    maxRetryAfterMs: 10000, // 429 일 때 서버가 알려 준 대기 시간이 이보다 길면 기다리지 않고 알린다
  },

  // 설정 화면의 "서버 추가"에서 고르는 것. needsKey: API 키를 넣어야 쓸 수 있다.
  presets: [
    { id: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", body: { temperature: 0 } },
    { id: "lmstudio", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", body: { temperature: 0 } },
    { id: "vllm", name: "vLLM", baseUrl: "http://127.0.0.1:8000/v1", body: { temperature: 0, max_tokens: 4096 }, concurrency: 4 },
    { id: "openai", name: "OpenAI API", baseUrl: "https://api.openai.com/v1", body: {}, needsKey: true },
    { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", body: {}, needsKey: true },
  ],

  // 번역할 언어. name 은 프롬프트에 쓰는 영어 이름, label 은 설정 화면에 보이는 이름.
  // 처음 값은 브라우저 언어를 따른다 (목록에 없으면 영어). 설정 화면에서 바꾼다.
  languages: [
    { code: "ko", name: "Korean", label: "한국어" },
    { code: "en", name: "English", label: "English" },
    { code: "ja", name: "Japanese", label: "日本語" },
    { code: "zh-CN", name: "Simplified Chinese", label: "简体中文" },
    { code: "zh-TW", name: "Traditional Chinese", label: "繁體中文" },
    { code: "es", name: "Spanish", label: "Español" },
    { code: "fr", name: "French", label: "Français" },
    { code: "de", name: "German", label: "Deutsch" },
  ],

  // 읽기 패널 (지금 보는 글 요약 · 분석)
  reader: {
    maxChars: 120000, // 본문이 이보다 길면 앞부분만 보낸다 (모델이 한 번에 읽을 수 있는 양에 맞춰 조절)
    maxQuoteChars: 4000, // 선택해서 묻는 부분의 길이 한도
    minChars: 200, // 본문이 이보다 짧으면 "본문을 찾지 못했습니다"
    requestTimeoutMs: 300000, // 긴 글의 분석은 번역보다 오래 걸린다
    keywordTimeoutMs: 90000, // 남길 때 키워드를 묻는 짧은 요청. 이 안에 못 받으면 키워드 없이 남긴다
    compareTimeoutMs: 60000, // 전에 읽은 글과 비교하는 짧은 요청. 이 안에 못 받으면 비교 없이 둔다
  },

  // 한 번에 보내는 양과 속도
  batch: {
    maxBlocksPerRequest: 4,
    maxCharsPerRequest: 8000,
    maxConcurrentRequests: 2, // 서버 설정에 동시 요청 수가 없을 때 쓰는 값
    intervalMs: 200, // 요청 시작 사이 간격
    debounceMs: 300, // 화면에 들어온 블록을 모으는 시간
  },

  // 무엇을 번역할지 ("본문만")
  rules: {
    minWords: 4, // 제목이 아닌 블록은 단어 4개 이상이거나
    minChars: 24, // 24자 이상일 때만 번역
    cjkMinChars: 8, // 띄어쓰기 없는 일본어·중국어 원문 기준
    targetScriptRatio: 0.5, // 글자의 절반 넘게 이미 번역할 언어의 글자면 건너뜀 (한국어·일본어·중국어만 판정)
    rootMargin: "0% 0px 35% 0px", // 화면 아래로 이만큼 미리 번역
    minFrameWidth: 320, // 이보다 작은 프레임(광고·추적용)은 번역하지 않는다
    minFrameHeight: 240,
    maxUnclampHeight: 240, // 번역문이 잘릴 때 높이 제한을 풀어 줄 상자의 최대 높이(px). 줄 수 제한은 항상 푼다
  },
};
