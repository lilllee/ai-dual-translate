// 모델의 답(Markdown)을 HTML 로 바꾼다. 변환은 vendor/words (WebAssembly) 가 한다.
// 백그라운드에서만 쓴다: 웹 페이지 안에서는 그 페이지의 보안 정책(CSP)이 WebAssembly 를 막는 곳이 있다.
// 여기서 나온 HTML 은 화면에 그대로 넣지 않는다. 패널이 허용한 요소만 골라 다시 만든다 (content/panel.js).
import { Renderer, renderToHtml } from "../vendor/words/core.js";
import wasmBytes from "../vendor/words/words-no-math.wasm.mjs";

const decoder = new TextDecoder();

/**
 * load: 변환기를 만드는 함수. 처음 쓸 때 한 번만 부른다. 실패하면(WebAssembly 가 꺼진 환경 등)
 * 그 뒤로는 계속 null 을 돌려주고, 패널은 답을 글자 그대로 보여 준다.
 */
export function makeRenderer(load) {
  let state; // undefined: 아직 만들지 않음, null: 만들지 못함
  return (source, { incomplete = false } = {}) => {
    if (state === undefined) {
      try {
        state = { renderer: load() };
      } catch {
        state = null;
      }
    }
    if (!state) return null;
    try {
      // skipHtml: 답에 든 HTML 태그는 옮기지 않는다. cjk: 한국어에서 조사·따옴표에 붙은 강조도 알아본다.
      // incomplete: 쓰는 중인 글의 닫히지 않은 강조·코드를 닫아서 보여 준다.
      return decoder.decode(renderToHtml(state, source, { skipHtml: true, cjk: true, incomplete }));
    } catch {
      return null;
    }
  };
}

export const renderMarkdown = makeRenderer(() => new Renderer(new WebAssembly.Module(wasmBytes)));
