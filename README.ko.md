# ai-dual-translate

[English](README.md)

크롬 / 엣지 확장. 원문 아래 줄에 번역문을 붙이고, 지금 보는 글을 요약한다.
모델은 내 것을 쓴다: Ollama, LM Studio, vLLM, 그 밖의 OpenAI 호환 API. 이 중 하나는 있어야 한다 — 모델이 딸려 오지 않는다.

> 개인용 프로젝트입니다. 제가 쓰려고 만들고, 쓰다가 불편한 것을 고칩니다.
> 가져다 쓰거나 포크하는 것은 자유지만, 이슈와 PR 에는 답하지 못할 수 있습니다.

![문단마다 아래에 번역문이 붙은 화면](docs/images/translate.png)

![글 옆에 열린 요약 패널](docs/images/summary.png)

## 설치

```
git clone https://github.com/lilllee/ai-dual-translate.git
```

git 이 없으면 GitHub 에서 **Code → Download ZIP** 으로 받아 압축을 푼다.

`chrome://extensions` (엣지는 `edge://extensions`) → 개발자 모드 → "압축해제된 확장 프로그램을 로드합니다" → 폴더 선택.

설정 화면이 열린다. 모델 서버를 추가하고 **연결 확인** → **저장**.
**연결 확인**은 짧은 문장 하나를 실제로 번역시켜 보고 걸린 시간을 보여 준다. 모델이 답하기 전에 추론(thinking)을 하고 있으면 그렇다고 알리고, 추론을 끄는 값을 넣는 단추를 보여 준다.

업데이트: `git pull` 한 뒤 확장 페이지에서 새로고침 단추. 자동 업데이트는 없다.

## 사용

1. 아이콘 클릭 → 모델 선택
2. "이 탭 번역 켜기" (또는 `Alt+A`)

화면에 보이는 문단만 번역한다. 스크롤하면 이어서 한다. 메뉴·버튼·코드는 건드리지 않는다. 이미 번역할 언어로 쓰인 문단은 건너뛴다.

번역문은 브라우저를 닫을 때까지 기억한다. 새로고침하거나 같은 글을 다시 열어도 모델에 다시 묻지 않는다. 새로 번역받으려면 아이콘 → **다시 번역**.

## 요약 · 분석

보고 있는 글을 URL 복사해서 AI한테 붙여 넣는 대신:

- `Alt+S` → 요약
- 아이콘 → "이 글 요약" / "이 글 분석"
- 페이지 우클릭 → "이 글 요약" / "이 글 분석"

오른쪽에 패널이 뜬다. 본문만 뽑아서 보낸다 (메뉴·사이드바·댓글 제외, iframe 안의 글도 됨). 답은 쓰는 대로 보인다.
패널에서 이어서 물어볼 수 있다. `Esc` 로 닫는다.
글의 첫 요약·분석도 같은 방식으로 기억한다. **다시 만들기**를 누르면 새로 받는다.

단축키가 안 먹으면 `chrome://extensions/shortcuts` 에서 지정.

## 모델 서버

OpenAI 의 `/v1/chat/completions` 를 말하는 서버면 뭐든 된다.

아이콘 → **서버 설정** → **서버 추가**: Ollama, LM Studio, vLLM, OpenAI API, OpenRouter, 또는 주소 직접 입력. 내 컴퓨터에서 켜져 있는 서버에는 표시가 붙는다.
주소와 API 키는 이 브라우저에만 저장된다.

**동시 요청 수** (서버마다, 1~8, 기본 2): 번역 요청을 한꺼번에 몇 개 보낼지. 여러 요청을 함께 처리하는 서버(vLLM)는 4 로 올리면 빨라진다. 한 번에 하나씩 처리하는 서버는 2 보다 올려도 빨라지지 않는다.

서버가 HTTP 429 와 함께 `Retry-After` 를 보내면 그 시간만큼 기다렸다가 한 번 더 보낸다 (10초까지. 더 길면 기다리지 않고 알려 준다).

### Ollama

Ollama 는 허락하지 않은 브라우저 확장의 요청을 받지 않는다. 모델 목록은 뜨는데 번역은 HTTP 403 으로 실패한다.
`OLLAMA_ORIGINS` 를 설정하고 Ollama 를 다시 켠다:

```
# 윈도우 (PowerShell). 그다음 트레이에서 Ollama 를 종료하고 다시 실행
setx OLLAMA_ORIGINS "chrome-extension://*"

# macOS. 그다음 Ollama 앱을 다시 실행
launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"

# 리눅스 (systemd): systemctl edit ollama 로 [Service] 아래에 아래 줄을 넣고 systemctl restart ollama
Environment="OLLAMA_ORIGINS=chrome-extension://*"

# 또는 한 번만
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
```

`chrome-extension://*` 는 설치된 모든 확장이 Ollama 를 쓸 수 있게 한다. 이 확장만 허락하려면 확장 페이지에 보이는 ID 를 쓴다: `chrome-extension://<ID>`.

긴 글은 컨텍스트 길이가 넉넉해야 한다. 요약이 글의 뒷부분을 빼먹으면 `OLLAMA_CONTEXT_LENGTH` 를 올린다.

윈도우의 Ollama 0.40.19 에서 확인했다 ("한 번만" 방식).

### ChatGPT 구독으로 쓰기

로컬 프록시([CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI))를 거친다.
에이전트(Claude Code, Codex)에게 [docs/AGENT_SETUP.md](docs/AGENT_SETUP.md) 를 주고 시키거나, 직접 하려면 [docs/PROXY.md](docs/PROXY.md).
공식 경로가 아니라서 서비스 약관에 걸릴 수 있다. 본인 책임으로 쓴다.

### 내 기본값

`config.local.example.json` 을 `config.local.json` 으로 복사해서 고친다. 기본 서버 목록 대신 쓰이고, git 에 올라가지 않는다.

## 언어

화면은 브라우저 언어를 따라 한국어 또는 영어.
번역할 언어는 설정 화면에서 고른다: 한국어, 영어, 일본어, 중국어(간체·번체), 스페인어, 프랑스어, 독일어. 처음 값은 브라우저 언어.

시험은 대부분 영어 → 한국어로 했다. 다른 언어는 같은 프롬프트를 쓰지만 거의 시험하지 않았다.

## 개인정보

- 페이지의 글은 내가 설정한 서버로만 간다. 따로 모으는 것도, 우리 쪽 서버도 없다.
- 서버 주소와 API 키는 이 브라우저에만 저장된다 (`chrome.storage.local`).
- 번역문과 글의 첫 요약·분석은 같은 글을 두 번 보내지 않도록 브라우저 메모리에 둔다 (`chrome.storage.session`). 디스크에 쓰지 않고, 브라우저를 닫으면 없어진다.
- 번역할 때 문단과 함께 페이지 제목을 문맥으로 보낸다.
- 모든 사이트 접근 권한을 받는 까닭: 번역·요약하려는 어느 페이지에서든 글을 읽고 써야 한다. 그 페이지에서 켜기 전에는 글을 읽지도 보내지도 않는다.

## 한계

- 크롬 / 엣지 116 이상. 파이어폭스는 안 된다.
- `chrome://` 페이지, 확장 스토어, 내장 PDF 보기에서는 안 된다.
- 본문 찾기는 규칙 기반이다. 글 목록이나 포털 화면에서는 엉뚱한 곳을 고를 수 있다.
- 글이 아주 길면 앞 12만 자만 보낸다 (`lib/config.js` 의 `reader.maxChars`).
- 패널이 페이지를 420px 덮는다.
- 영어·스페인어처럼 같은 글자를 쓰는 언어로 번역할 때는 브라우저의 언어 감지로 이미 그 언어인 문단을 가린다. 감지가 확실하지 않은 짧은 줄은 그대로 보낸다. 모델이 그대로 돌려주면 붙이지 않는다.

## 구조

```
manifest.json
background.js        요청 대행, 켜기/끄기
content/content.js   문단 찾기, 번역문 붙이기
content/rules.js     무엇을 번역할지
content/rich.js      링크·강조 보존
content/article.js   본문 뽑기 (요약·분석용)
content/panel.js     요약·분석 패널
content/i18n.js      화면 문구 (한국어·영어)
lib/ai-client.js     chat/completions 호출
lib/prompts.js       프롬프트
lib/render.js        답(Markdown) → HTML
lib/settings.js      서버 목록, 모델, 언어
popup/  options/     화면
vendor/words/        @pierre/words 코어 (Markdown 변환기, WASM)
_locales/            브라우저가 읽는 이름·설명
```

빌드 단계 없음. npm 의존성 없음.

## 테스트

```
npm test               # 단위. node 22 이상만 있으면 됨
npm run test:e2e:setup # 진짜 브라우저 + 가짜 모델: 첫 설치, 설정 화면, 언어
npm run test:e2e       # 진짜 브라우저 + 진짜 모델. config.local.json 필요
npm run test:e2e:long  # 답이 늦게 오는 모델 (1분쯤 걸림)
```

## 라이선스

MIT. `vendor/words/` 는 Apache-2.0 (그 폴더의 파일 참고).
