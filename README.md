# ai-dual-translate

```
The service worker is the extension's event handler.
서비스 워커는 확장 프로그램의 이벤트 핸들러입니다.
```

## 설치

```
git clone <이 저장소>
```

`chrome://extensions` → 개발자 모드 → "압축해제된 확장 프로그램을 로드합니다" → 폴더 선택.

## 사용

1. 아이콘 클릭 → 모델 선택
2. "이 탭 번역 켜기" (또는 `Alt+A`)

화면에 보이는 문단만 번역한다. 스크롤하면 이어서 한다. 메뉴·버튼·코드는 건드리지 않는다.

## 요약 · 분석

보고 있는 글을 URL 복사해서 AI한테 붙여 넣는 대신:

- `Alt+S` → 요약
- 아이콘 → "이 글 요약" / "이 글 분석"
- 페이지 우클릭 → "이 글 요약" / "이 글 분석"

오른쪽에 패널이 뜬다. 본문만 뽑아서 보낸다 (메뉴·사이드바·댓글 제외, iframe 안의 글도 됨). 답은 쓰는 대로 보인다.
패널에서 이어서 물어볼 수 있다. `Esc` 로 닫는다.

단축키가 안 먹으면 `chrome://extensions/shortcuts` 에서 지정.
글이 아주 길면 앞 12만 자만 보낸다. `lib/config.js` 의 `reader.maxChars`.

## 모델

OpenAI 호환(`/v1/chat/completions`)이면 뭐든 된다. vLLM, Ollama, LM Studio, 프록시.

기본값은 `http://127.0.0.1:8000/v1`. 바꾸는 방법은 둘 중 하나:

- 아이콘 → **서버 설정** (브라우저에만 저장됨)
- `config.local.example.json` → `config.local.json` 으로 복사해서 수정 (git에 안 올라감)

### ChatGPT 구독으로 쓰기

에이전트(Claude Code, Codex)한테 아래 md 로 작업 지시

```
docs/AGENT_SETUP.md 
```

직접 하는 방법 [docs/PROXY.md](docs/PROXY.md).

## 구조

```
manifest.json
background.js        요청 대행, 켜기/끄기
content/content.js   문단 찾기, 번역문 붙이기
content/rules.js     무엇을 번역할지
content/rich.js      링크·강조 보존
content/article.js   본문 뽑기 (요약·분석용)
content/panel.js     요약·분석 패널
lib/ai-client.js     chat/completions 호출
lib/prompts.js       프롬프트
lib/render.js        답(Markdown) → HTML
lib/settings.js      서버 목록, 모델 선택
popup/  options/     화면
vendor/words/        @pierre/words 코어 (Markdown 변환기, WASM)
```

## 테스트

```
npm test              # 단위. node만 있으면 됨
npm run test:e2e      # 진짜 브라우저 + 진짜 모델. config.local.json 필요
npm run test:e2e:long # 답이 늦게 오는 모델 (1분쯤 걸림)
```