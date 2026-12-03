// 화면 문구 (한국어 · 영어). 브라우저 언어가 한국어면 한국어, 아니면 영어.
// content script(일반 스크립트), service worker, 팝업·설정 화면, node 테스트가 함께 쓰므로 import/export 없이 전역에 올린다.
// (chrome.i18n.getMessage 는 쓰지 않는다: 오래된 브라우저의 service worker 에는 없다.)
// manifest.json 의 이름·설명만은 브라우저가 직접 읽으므로 _locales/ 에 따로 있다.
// 문구를 더하거나 뺄 때는 두 언어를 함께 고친다 (tests/i18n.test.js 가 확인한다).
(() => {
  const MESSAGES = {
    en: {
      // 공통
      retry: "Try again",
      close: "Close",
      actSummary: "Summarize this page",
      actAnalysis: "Analyze this page",

      // 오류: 무엇이 잘못됐고 무엇을 하면 되는지
      errEmpty: "The model server returned an empty reply.",
      errEmptyAnswer: "The model returned an empty answer.",
      errAborted: "Request cancelled.",
      errTimeout: "The model server did not respond within {seconds} seconds.",
      errNetwork: "Cannot reach the model server ({url}). Check that it is running and that the address is right (extension icon → Server settings).",
      errNotApi: "This address is not an OpenAI-compatible API. Check the port: {url}",
      errHttp: "Model server error (HTTP {status}): {detail}",
      errRateLimited: "The model server is limiting requests. Try again in {seconds} seconds.",
      errUnauthorized: "The model server rejected the API key (HTTP 401). Check the key in Server settings. {detail}",
      errNotFound: "The model server could not find what was asked for (HTTP 404). Check the model name ({model}) and the address. {detail}",
      errOriginBlocked:
        "The model server refused requests from this extension (HTTP 403). With Ollama, set OLLAMA_ORIGINS and restart it — see the Ollama section of the README.",
      errBadResponse: "Could not understand the model server's reply.",
      errNoModel: "No model selected. Click the extension icon and pick a model.",
      errModelList: "not a model list",
      errDisconnected: "Lost the connection to the extension. Reload this page.",
      errReloaded: "The extension was reloaded. Reload this page.",
      errPortClosed: "Lost the connection to the extension. Try again.",
      errUnknown: "Translation failed for an unknown reason.",

      // 팝업
      toggleOn: "Translate this tab",
      toggleOff: "Stop translating this tab",
      redo: "Translate again",
      redoHint: "Forget the translations kept for this browser session and translate this tab again",
      popupUnavailable: "Translation is not available on this page.",
      popupPaused: "Paused after a model server error. Pick another model to continue.",
      modelHeading: "Model",
      serverSettings: "Server settings",
      shortcutHint: "Alt+A translate · Alt+S summarize",
      checking: "Checking…",
      connected: "Connected",
      notConnected: "Not connected",
      modelsWhenUp: "Models appear here once the server is running.",

      // 읽기 패널
      tabSummary: "Summary",
      tabAnalysis: "Analysis",
      panelLabel: "Summary and analysis",
      closeEsc: "Close (Esc)",
      askPlaceholder: "Ask more about this page",
      ask: "Ask",
      copy: "Copy answer",
      copied: "Copied",
      regenerate: "Regenerate",
      cachedAnswer: "Shown from earlier in this browser session. Use Regenerate for a new answer.",
      stop: "Stop",
      reread: "Read again",
      reading: "Reading the page…",
      writing: "Writing…",
      noArticle: "Could not find an article to summarize on this page.",
      noArticleHint: "Open a single article rather than a list or a search results page, then try again.",
      metaChars: "{chars} characters",
      metaTruncated: "The article is long: read the first {chars} characters of {total}.",

      // 설정 화면
      optionsTitle: "Dual Translate — Settings",
      welcomeTitle: "Three steps to start",
      welcomeStep1: "Add the server that runs your model. Ollama, LM Studio, vLLM or any OpenAI-compatible API works.",
      welcomeStep2: "Press “Test connection”, then “Save”.",
      welcomeStep3: "Click the extension icon on any page, pick a model, and turn translation on.",
      langHeading: "Language",
      langLead: "Translations, summaries and analyses are written in this language.",
      serversHeading: "Model servers",
      serversLead: "Register OpenAI-compatible servers (/v1/chat/completions). Pick which model to use from the extension icon.",
      presetHeading: "Add a server",
      presetCustom: "Other",
      presetRunning: "running",
      fieldName: "Name",
      fieldUrl: "Address",
      fieldKey: "API key",
      keyPlaceholder: "leave empty if none",
      fieldModels: "Models to add by hand",
      modelsPlaceholder: "comma-separated, e.g. gpt-5.1(low)",
      fieldConcurrency: "Requests at once",
      concurrencyHint: "If your server can handle several requests at once (such as vLLM), try 4 for faster translation. If it handles one at a time, use 2 or fewer.",
      fieldBody: "Extra request values (JSON)",
      test: "Test connection",
      remove: "Remove",
      reset: "Restore defaults",
      save: "Save",
      saved: "Saved.",
      defaultsLoaded: "Defaults loaded. Press Save to apply.",
      testOk: "Connected — {count} models",
      testOkTimed: "Connected — {count} models · {model} replied in {seconds} s",
      testHintReasoning: "The model is thinking, which slows down translation. Add an extra request value to turn thinking off.",
      testApplyVllm: "Add the vLLM setting for Qwen",
      testHintSlow: "The response was slow. If the model is still loading, try again. If it stays slow, check whether the model uses reasoning.",
      testNoModel: "The server could not find the model {model} (HTTP 404).",
      testTimeout: "The translation request timed out after {seconds} s.",
      testHttp: "The translation request failed (HTTP {status}). {detail}",
      testBadReply: "The server did not return a valid translation response.",
      testFail: "Not connected ({reason})",
      testBlocked: "The model list came back, but requests are refused (HTTP 403). With Ollama, set OLLAMA_ORIGINS and restart it.",
      testBadKey: "The server rejected the API key (HTTP 401).",
      bodyInvalid: "Extra request values must be a JSON object",
      urlInvalid: "A server has an empty or invalid address. (e.g. http://127.0.0.1:11434/v1)",
    },

    ko: {
      retry: "다시 시도",
      close: "닫기",
      actSummary: "이 글 요약",
      actAnalysis: "이 글 분석",

      errEmpty: "모델 서버가 빈 응답을 돌려주었습니다.",
      errEmptyAnswer: "모델이 빈 답을 돌려주었습니다.",
      errAborted: "요청을 그만두었습니다.",
      errTimeout: "모델 서버가 {seconds}초 안에 응답하지 않았습니다.",
      errNetwork: "모델 서버에 연결할 수 없습니다 ({url}). 서버가 켜져 있는지, 주소가 맞는지 확인하세요 (확장 아이콘 → 서버 설정).",
      errNotApi: "이 주소는 OpenAI 호환 API가 아닙니다. 포트를 확인하세요: {url}",
      errHttp: "모델 서버 오류 (HTTP {status}): {detail}",
      errRateLimited: "모델 서버가 요청 수를 제한하고 있습니다. {seconds}초 뒤에 다시 시도하세요.",
      errUnauthorized: "모델 서버가 API 키를 받아들이지 않았습니다 (HTTP 401). 서버 설정에서 키를 확인하세요. {detail}",
      errNotFound: "모델 서버가 요청한 것을 찾지 못했습니다 (HTTP 404). 모델 이름({model})과 주소를 확인하세요. {detail}",
      errOriginBlocked:
        "모델 서버가 이 확장의 요청을 거부했습니다 (HTTP 403). Ollama 라면 OLLAMA_ORIGINS 를 설정하고 다시 켜야 합니다 — README 의 Ollama 항목을 보세요.",
      errBadResponse: "모델 서버 응답 형식을 이해할 수 없습니다.",
      errNoModel: "모델을 고르지 않았습니다. 확장 아이콘을 눌러 모델을 선택해 주세요.",
      errModelList: "모델 목록 형식이 아닙니다",
      errDisconnected: "확장 프로그램과 연결이 끊겼습니다. 페이지를 새로고침해 주세요.",
      errReloaded: "확장 프로그램이 새로고침됐습니다. 이 페이지를 새로고침해 주세요.",
      errPortClosed: "확장 프로그램과 연결이 끊겼습니다. 다시 시도해 주세요.",
      errUnknown: "알 수 없는 오류로 번역하지 못했습니다.",

      toggleOn: "이 탭 번역 켜기",
      toggleOff: "이 탭 번역 끄기",
      redo: "다시 번역",
      redoHint: "기억해 둔 번역을 버리고 이 탭을 처음부터 다시 번역합니다",
      popupUnavailable: "이 페이지에서는 번역을 쓸 수 없습니다.",
      popupPaused: "모델 서버 오류로 멈춰 있습니다. 다른 모델을 고르면 이어서 번역합니다.",
      modelHeading: "모델",
      serverSettings: "서버 설정",
      shortcutHint: "Alt+A 번역 · Alt+S 요약",
      checking: "확인 중…",
      connected: "연결됨",
      notConnected: "연결 안 됨",
      modelsWhenUp: "서버가 켜지면 모델 목록이 보입니다.",

      tabSummary: "요약",
      tabAnalysis: "분석",
      panelLabel: "글 요약 · 분석",
      closeEsc: "닫기 (Esc)",
      askPlaceholder: "이 글에 대해 더 묻기",
      ask: "묻기",
      copy: "답 복사",
      copied: "복사했습니다",
      regenerate: "다시 만들기",
      cachedAnswer: "앞서 만든 답을 다시 보여 드립니다. 새로 받으려면 '다시 만들기'를 누르세요.",
      stop: "중지",
      reread: "다시 읽기",
      reading: "본문을 읽는 중…",
      writing: "쓰는 중…",
      noArticle: "이 페이지에서 요약할 본문을 찾지 못했습니다.",
      noArticleHint: "글 목록이나 검색 결과가 아니라 글 하나를 연 화면에서 다시 열어 보세요.",
      metaChars: "본문 {chars}자",
      metaTruncated: "본문이 길어 앞부분 {chars}자만 읽었습니다 (전체 {total}자)",

      optionsTitle: "Dual Translate — 설정",
      welcomeTitle: "세 단계면 시작합니다",
      welcomeStep1: "모델을 돌리는 서버를 추가합니다. Ollama, LM Studio, vLLM, 그 밖의 OpenAI 호환 API 모두 됩니다.",
      welcomeStep2: "“연결 확인”을 누른 뒤 “저장”을 누릅니다.",
      welcomeStep3: "아무 페이지에서나 확장 아이콘을 눌러 모델을 고르고 번역을 켭니다.",
      langHeading: "언어",
      langLead: "번역문과 요약·분석을 이 언어로 씁니다.",
      serversHeading: "모델 서버",
      serversLead: "OpenAI 호환(/v1/chat/completions) 서버를 등록합니다. 어떤 모델을 쓸지는 확장 아이콘을 눌러 고릅니다.",
      presetHeading: "서버 추가",
      presetCustom: "직접 입력",
      presetRunning: "켜져 있음",
      fieldName: "이름",
      fieldUrl: "주소",
      fieldKey: "API 키",
      keyPlaceholder: "없으면 비워 둠",
      fieldModels: "직접 추가할 모델",
      modelsPlaceholder: "쉼표로 구분. 예: gpt-5.1(low)",
      fieldConcurrency: "동시 요청 수",
      concurrencyHint: "여러 요청을 함께 처리하는 서버(vLLM 등)는 4 정도로 올리면 번역이 빨라집니다. 한 번에 하나씩 처리하는 서버는 2 이하로 두세요.",
      fieldBody: "추가 요청 값 (JSON)",
      test: "연결 확인",
      remove: "삭제",
      reset: "기본값으로 되돌리기",
      save: "저장",
      saved: "저장했습니다.",
      defaultsLoaded: "기본값을 불러왔습니다. 저장을 눌러야 반영됩니다.",
      testOk: "연결됨 — 모델 {count}개",
      testOkTimed: "연결됨 — 모델 {count}개 · {model} 응답 {seconds}초",
      testHintReasoning: "모델이 추론(thinking)을 하고 있어 번역이 느립니다. 추가 요청 값에 추론을 끄는 값을 넣으세요.",
      testApplyVllm: "vLLM · Qwen 값 넣기",
      testHintSlow: "응답이 느립니다. 모델을 처음 올리는 중이면 한 번 더 확인해 보세요. 계속 느리면 추론형 모델인지 확인하세요.",
      testNoModel: "서버에서 {model} 모델을 찾지 못했습니다 (HTTP 404).",
      testTimeout: "{seconds}초 안에 번역 응답을 받지 못했습니다.",
      testHttp: "번역 요청에 실패했습니다 (HTTP {status}). {detail}",
      testBadReply: "서버가 올바른 번역 응답을 보내지 않았습니다.",
      testFail: "연결 안 됨 ({reason})",
      testBlocked: "모델 목록은 받았지만 요청은 거부됩니다 (HTTP 403). Ollama 라면 OLLAMA_ORIGINS 를 설정하고 다시 켜야 합니다.",
      testBadKey: "서버가 API 키를 받아들이지 않았습니다 (HTTP 401).",
      bodyInvalid: "추가 요청 값이 올바른 JSON 객체가 아닙니다",
      urlInvalid: "주소가 비었거나 올바르지 않은 서버가 있습니다. (예: http://127.0.0.1:11434/v1)",
    },
  };

  // 브라우저 언어 표시("ko-KR" 등)에서 쓸 문구 언어를 고른다.
  const pick = (tag) => (String(tag ?? "").toLowerCase().startsWith("ko") ? "ko" : "en");

  let language = pick(globalThis.chrome?.i18n?.getUILanguage?.());

  // 문구를 꺼내 {이름} 자리에 값을 끼워 넣는다. 없는 문구는 이름을 그대로 돌려준다.
  function t(key, values = {}) {
    const text = MESSAGES[language][key] ?? MESSAGES.en[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole));
  }

  // HTML 의 data-i18n="이름" 은 글자로, data-i18n-속성="이름" 은 그 속성으로 채운다.
  function localize(root) {
    for (const node of root.querySelectorAll("*")) {
      for (const { name, value } of [...node.attributes]) {
        if (name === "data-i18n") node.textContent = t(value);
        else if (name.startsWith("data-i18n-")) node.setAttribute(name.slice("data-i18n-".length), t(value));
      }
    }
    if (root.documentElement) root.documentElement.lang = language;
  }

  globalThis.__dualtrI18n = {
    MESSAGES,
    t,
    pick,
    localize,
    language: () => language,
    setLanguage: (next) => (language = next in MESSAGES ? next : "en"),
  };
})();
