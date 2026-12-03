import { test } from "node:test";
import assert from "node:assert/strict";
import "../content/markdown.js";

const { parseMarkdown } = globalThis.__dualtrMarkdown;

const text = (value) => ({ type: "text", text: value });

test("빈 줄로 나뉜 글은 문단이 된다", () => {
  assert.deepEqual(parseMarkdown("첫 문단입니다.\n\n둘째 문단입니다."), [
    { type: "paragraph", inline: [text("첫 문단입니다.")] },
    { type: "paragraph", inline: [text("둘째 문단입니다.")] },
  ]);
});

test("이어진 줄은 한 문단으로 합친다", () => {
  assert.deepEqual(parseMarkdown("첫 줄\n둘째 줄"), [{ type: "paragraph", inline: [text("첫 줄 둘째 줄")] }]);
});

test("# 의 개수가 제목 단계다", () => {
  assert.deepEqual(parseMarkdown("## 핵심 내용\n### 세부"), [
    { type: "heading", level: 2, inline: [text("핵심 내용")] },
    { type: "heading", level: 3, inline: [text("세부")] },
  ]);
});

test("- 와 * 로 시작하는 줄은 목록이 된다", () => {
  assert.deepEqual(parseMarkdown("- 하나\n* 둘"), [
    {
      type: "list",
      ordered: false,
      items: [
        { depth: 0, inline: [text("하나")] },
        { depth: 0, inline: [text("둘")] },
      ],
    },
  ]);
});

test("들여쓴 항목은 한 단계 안쪽이다", () => {
  const [list] = parseMarkdown("- 바깥\n  - 안쪽\n    - 더 안쪽");
  assert.deepEqual(list.items.map((item) => item.depth), [0, 1, 2]);
});

test("숫자 목록은 순서 있는 목록이다", () => {
  const [list] = parseMarkdown("1. 먼저\n2. 다음");
  assert.equal(list.ordered, true);
  assert.deepEqual(list.items.map((item) => item.inline[0].text), ["먼저", "다음"]);
});

test("목록 항목이 다음 줄로 이어지면 같은 항목에 붙인다", () => {
  const [list] = parseMarkdown("- 긴 항목이\n  다음 줄로 이어진다\n- 둘째");
  assert.deepEqual(list.items.map((item) => item.inline[0].text), ["긴 항목이 다음 줄로 이어진다", "둘째"]);
});

test("굵게·기울임·코드·링크를 알아본다", () => {
  assert.deepEqual(parseMarkdown("**핵심**은 `fetch` 와 *강조*, [문서](https://example.com/a) 다.")[0].inline, [
    { type: "bold", text: "핵심" },
    text("은 "),
    { type: "code", text: "fetch" },
    text(" 와 "),
    { type: "italic", text: "강조" },
    text(", "),
    { type: "link", text: "문서", href: "https://example.com/a" },
    text(" 다."),
  ]);
});

test("http(s) 가 아닌 링크는 글자로만 남긴다", () => {
  assert.deepEqual(parseMarkdown("[눌러 보세요](javascript:alert(1))")[0].inline, [text("눌러 보세요")]);
});

test("닫히지 않은 굵게 표시는 글자 그대로 둔다 (쓰는 도중의 글)", () => {
  assert.deepEqual(parseMarkdown("**아직 쓰는")[0].inline, [text("**아직 쓰는")]);
});

test("곱셈 기호처럼 띄어 쓴 별표는 강조가 아니다", () => {
  assert.deepEqual(parseMarkdown("3 * 4 * 5")[0].inline, [text("3 * 4 * 5")]);
});

test("코드 블록은 안의 표시를 해석하지 않는다", () => {
  assert.deepEqual(parseMarkdown("```js\nconst a = **1**;\n# 제목 아님\n```\n뒤 문단"), [
    { type: "code", text: "const a = **1**;\n# 제목 아님" },
    { type: "paragraph", inline: [text("뒤 문단")] },
  ]);
});

test("닫히지 않은 코드 블록도 코드로 보여 준다 (쓰는 도중의 글)", () => {
  assert.deepEqual(parseMarkdown("```\nline 1\nline 2"), [{ type: "code", text: "line 1\nline 2" }]);
});

test("> 로 시작하는 줄은 인용이다", () => {
  assert.deepEqual(parseMarkdown("> 인용한 말\n> 이어서"), [{ type: "quote", inline: [text("인용한 말 이어서")] }]);
});

test("--- 는 구분선이다", () => {
  assert.deepEqual(parseMarkdown("위\n\n---\n\n아래").map((block) => block.type), ["paragraph", "rule", "paragraph"]);
});

test("꺾쇠 든 글은 태그가 아니라 글자다", () => {
  assert.deepEqual(parseMarkdown("<script>alert(1)</script> 를 쓴다")[0].inline, [text("<script>alert(1)</script> 를 쓴다")]);
});

test("빈 글은 빈 결과", () => {
  assert.deepEqual(parseMarkdown("  \n\n "), []);
});
