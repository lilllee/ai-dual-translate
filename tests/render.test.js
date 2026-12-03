import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRenderer, renderMarkdown } from "../lib/render.js";

// 모델의 답(Markdown)을 HTML 로 바꾸는 부분. 변환 자체는 vendor/words 가 한다.
// 이 HTML 은 화면에 그대로 넣지 않는다: 패널이 허용한 요소만 골라 다시 만든다 (content/panel.js).

test("제목·목록·굵게·코드를 HTML 로 바꾼다", () => {
  const html = renderMarkdown("## 핵심\n\n- **서비스 워커**는 `이벤트`에 깨어난다\n  - 안쪽 항목\n");
  assert.match(html, /<h2>핵심<\/h2>/);
  assert.match(html, /<li><strong>서비스 워커<\/strong>는 <code>이벤트<\/code>에 깨어난다/);
  assert.match(html, /<ul>[\s\S]*<ul>[\s\S]*안쪽 항목[\s\S]*<\/ul>[\s\S]*<\/ul>/);
});

test("표를 그린다", () => {
  const html = renderMarkdown("| 항목 | 값 |\n|---|---:|\n| a | 1 |\n");
  assert.match(html, /<table>/);
  assert.match(html, /<th[^>]*>항목<\/th>/);
  assert.match(html, /<td[^>]*>1<\/td>/);
});

test("한국어: 따옴표·괄호에 붙은 굵은 글씨도 굵게 본다", () => {
  assert.match(renderMarkdown('**"인용"**도 굵게, **괄호(설명)**는 조사와 붙여 쓴다'), /<strong>&quot;인용&quot;<\/strong>도 굵게, <strong>괄호\(설명\)<\/strong>는/);
});

test("쓰는 중: 아직 닫히지 않은 강조·코드를 닫아서 보여 준다", () => {
  assert.match(renderMarkdown("답은 **굵게 쓰는", { incomplete: true }), /<strong>굵게 쓰는<\/strong>/);
  assert.match(renderMarkdown("답은 **굵게 쓰는"), /\*\*굵게 쓰는/); // 다 쓴 글이면 글자 그대로
});

test("답에 든 HTML 태그는 옮기지 않는다", () => {
  const html = renderMarkdown('앞 <img src=x onerror="alert(1)"> 뒤\n\n<script>alert(1)</script>\n\n<div onclick="x()">상자</div>\n');
  assert.doesNotMatch(html, /<img|<script|<div|onerror|onclick/);
  assert.match(html, /앞 +뒤/);
});

test("코드 안의 꺾쇠는 글자로 남는다", () => {
  assert.match(renderMarkdown("`<script>` 태그"), /<code>&lt;script&gt;<\/code> 태그/);
});

test("변환기를 쓸 수 없으면 null (패널이 글자 그대로 보여 준다), 다시 시도하지 않는다", () => {
  let tries = 0;
  const render = makeRenderer(() => {
    tries++;
    throw new Error("WebAssembly is disabled");
  });
  assert.equal(render("# 제목"), null);
  assert.equal(render("# 제목"), null);
  assert.equal(tries, 1);
});
