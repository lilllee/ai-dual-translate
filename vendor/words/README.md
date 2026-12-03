# vendor/words

[`@pierre/words`](https://www.npmjs.com/package/@pierre/words) 0.3.0 의 코어 두 파일을 그대로 가져온 것 (Apache-2.0, `LICENSE.md` · `NOTICE.md`).
Markdown → HTML 변환기. WebAssembly 로 돌아간다. 읽기 패널이 모델의 답을 그릴 때 쓴다 (`lib/render.js`).

| 파일 | 원본 |
| --- | --- |
| `core.js` | `dist/core.js` |
| `words-no-math.wasm.mjs` | `dist/words-no-math.wasm.mjs` (수식 기능을 뺀 빌드) |

수정하지 않는다. 올릴 때는 새 버전의 같은 파일로 바꾸고 `npm test` 를 돌린다:

```
npm pack @pierre/words        # 압축을 풀어 package/dist 에서 위 두 파일을 복사
```

패키지의 진입점(`dist/no-math.js`)은 불러오는 순간 WebAssembly 를 컴파일한다. 여기서는 그 대신
`lib/render.js` 가 처음 쓸 때 컴파일한다 (컴파일이 막힌 환경에서 확장 전체가 죽지 않게).
