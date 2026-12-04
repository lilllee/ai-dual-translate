import { test } from "node:test";
import assert from "node:assert/strict";
import "../content/article.js";

const { formatBlocks, truncateText, dominantNode, pickFrame } = globalThis.__dualtrArticle;

// ---------- 본문 글 만들기 ----------

test("문단은 빈 줄로 나누고, 제목·목록·인용·코드는 표시를 붙인다", () => {
  const text = formatBlocks([
    { kind: "heading", level: 1, text: "글 제목" },
    { kind: "paragraph", text: "첫 문단." },
    { kind: "heading", level: 3, text: "소제목" },
    { kind: "item", text: "항목 하나" },
    { kind: "item", text: "항목 둘" },
    { kind: "quote", text: "인용한 말" },
    { kind: "code", text: "const a = 1;\nconst b = 2;" },
    { kind: "paragraph", text: "끝 문단." },
  ]);
  assert.equal(
    text,
    [
      "# 글 제목",
      "첫 문단.",
      "### 소제목",
      "- 항목 하나\n- 항목 둘",
      "> 인용한 말",
      "```\nconst a = 1;\nconst b = 2;\n```",
      "끝 문단.",
    ].join("\n\n"),
  );
});

test("제목 단계는 4를 넘기지 않는다", () => {
  assert.equal(formatBlocks([{ kind: "heading", level: 6, text: "깊은 제목" }]), "#### 깊은 제목");
});

test("빈 글 조각은 버린다", () => {
  assert.equal(formatBlocks([{ kind: "paragraph", text: "  " }, { kind: "paragraph", text: "남는 글" }]), "남는 글");
});

// ---------- 너무 긴 글 자르기 ----------

test("formatBlocks: 코드 안에 백틱 줄이 있으면 울타리를 그보다 길게 쓴다", () => {
  // Markdown 을 설명하는 글의 <pre> 에는 ``` 가 들어 있다. 같은 길이의 울타리로 감싸면 코드 블록이 거기서 닫힌다.
  const text = formatBlocks([{ kind: "code", text: "```js\nconst a = 1;\n```" }, { kind: "paragraph", text: "다음 문단" }]);
  assert.equal(text, "````\n```js\nconst a = 1;\n```\n````\n\n다음 문단");
});

test("한도보다 짧은 글은 그대로다", () => {
  assert.deepEqual(truncateText("짧은 글", 100), { text: "짧은 글", truncated: false });
});

test("긴 글은 한도 안의 마지막 문단 경계에서 자른다", () => {
  const text = ["가".repeat(40), "나".repeat(40), "다".repeat(40)].join("\n\n");
  const result = truncateText(text, 100);
  assert.equal(result.truncated, true);
  assert.equal(result.text, ["가".repeat(40), "나".repeat(40)].join("\n\n"));
});

test("문단 경계가 너무 앞에 있으면 한도에서 그냥 자른다", () => {
  const text = "가".repeat(10) + "\n\n" + "나".repeat(500);
  const result = truncateText(text, 100);
  assert.equal(result.truncated, true);
  assert.equal(result.text.length, 100);
});

// ---------- 본문이 든 자리 찾기 ----------

// 화면 구조를 흉내 낸 나무: { name, weight(그 아래 본문 글자 수), children }
const node = (name, weight, children = []) => ({ name, weight, children });
const find = (root) => dominantNode(root, (n) => n.weight, (n) => n.children).name;

test("글자의 대부분을 품은 가장 안쪽 상자를 고른다", () => {
  const page = node("body", 1000, [
    node("header", 20),
    node("wrap", 960, [node("article", 900, [node("p1", 300), node("p2", 300), node("p3", 300)]), node("sidebar", 60)]),
    node("footer", 20),
  ]);
  assert.equal(find(page), "article");
});

test("어느 자식도 대부분을 차지하지 않으면 거기서 멈춘다", () => {
  const page = node("body", 1000, [node("left", 500), node("right", 500)]);
  assert.equal(find(page), "body");
});

test("글자가 없는 화면에서는 맨 위를 돌려준다", () => {
  assert.equal(find(node("body", 0, [node("div", 0)])), "body");
});

// ---------- 여러 프레임 중 고르기 ----------

const frame = (frameId, chars) => ({ frameId, article: chars === null ? null : { chars, text: "x".repeat(chars) } });

test("맨 위 프레임에 본문이 충분하면 그것을 쓴다", () => {
  assert.equal(pickFrame([frame(0, 3000), frame(5, 9000)]).frameId, 0);
});

test("맨 위 프레임이 거의 비었으면 글이 가장 많은 프레임을 쓴다 (본문이 iframe 안에 있는 블로그)", () => {
  assert.equal(pickFrame([frame(0, 120), frame(5, 300), frame(7, 4200)]).frameId, 7);
});

test("content script 가 없는 프레임(결과 없음)은 건너뛴다", () => {
  assert.equal(pickFrame([frame(0, null), frame(3, 800)]).frameId, 3);
  assert.equal(pickFrame([frame(0, null)]), null);
});
