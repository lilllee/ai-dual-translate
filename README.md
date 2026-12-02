# ai-dual-translate

원문은 그대로. 번역은 바로 아래 줄에.

크롬/엣지 확장. 번역은 **네가 고른 LLM**이 한다. 서버 없음, 계정 없음, 빌드 없음, 의존성 0개.

```
The service worker is the extension's event handler.
서비스 워커는 확장 프로그램의 이벤트 핸들러입니다.
```

## 설치

```
git clone <이 저장소>
```

`chrome://extensions` → 개발자 모드 → "압축해제된 확장 프로그램을 로드합니다" → 폴더 선택. 끝.

## 사용

1. 아이콘 클릭 → 모델 선택
2. "이 탭 번역 켜기" (또는 `Alt+A`)

화면에 보이는 문단만 번역한다. 스크롤하면 이어서 한다. 메뉴·버튼·코드는 건드리지 않는다.

## 모델

OpenAI 호환(`/v1/chat/completions`)이면 뭐든 된다. vLLM, Ollama, LM Studio, 프록시.

기본값은 `http://127.0.0.1:8000/v1`. 바꾸는 방법은 둘 중 하나:

- 아이콘 → **서버 설정** (브라우저에만 저장됨)
- `config.local.example.json` → `config.local.json` 으로 복사해서 수정 (git에 안 올라감)

ChatGPT 구독을 프록시로 붙이려면 [docs/PROXY.md](docs/PROXY.md).

로컬 모델을 쓰면 페이지 글은 네 PC 밖으로 나가지 않는다. 남의 API를 쓰면 나간다. 당연하다.

## 되는 것

- 링크·굵은 글씨가 번역문에도 살아 있음
- iframe, Shadow DOM (닫힌 것도)
- 줄 수 제한 걸린 카드에서 번역문이 잘리지 않음
- 서버가 죽으면 멈추고 알려줌. 다른 모델 고르면 이어서 함

## 안 되는 것

- 가려진 탭은 번역 안 한다. 돌아오면 한다. 안 보는 탭에 GPU 쓸 이유가 없다.
- 번역 품질은 모델 탓이다.

## 구조

```
manifest.json
background.js        요청 대행, 켜기/끄기
content/content.js   문단 찾기, 번역문 붙이기
content/rules.js     무엇을 번역할지
content/rich.js      링크·강조 보존
lib/ai-client.js     chat/completions 호출
lib/settings.js      서버 목록, 모델 선택
popup/  options/     화면
```

코드가 문서다. 길지 않다.

## 테스트

```
npm test              # 단위. node만 있으면 됨
npm run test:e2e      # 진짜 브라우저 + 진짜 모델. config.local.json 필요
```

e2e는 엣지를 띄운다. 크롬으로 하려면 `BROWSER="C:\...\chrome.exe"`.
