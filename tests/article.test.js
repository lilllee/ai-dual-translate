import { test } from "node:test";
import assert from "node:assert/strict";
import "../content/article.js";

const { formatBlocks, truncateText, dominantNode, leadBlocks, withoutCommentSection, originalLink, dayOf, linkedData, pickFrame } = globalThis.__dualtrArticle;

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

// ---------- 고른 상자 앞에 남은 본문 ----------

// 화면 순서의 글 조각: 제목 줄, 글쓴이의 글, 그리고 고른 상자(댓글 묶음) 안의 글
const piece = (text, extra = {}) => ({ kind: "paragraph", level: 0, linkChars: 0, inRoot: false, text, ...extra });
const talk = piece("댓글입니다. ".repeat(20), { inRoot: true });
const body = piece("글쓴이가 쓴 본문입니다. ".repeat(10));
const titles = ["개발자가 문서를 잘 쓰려면 | 어떤 사이트"];
const lead = (blocks) => leadBlocks(blocks, titles).map((block) => block.text);

test("제목과 고른 상자 사이에 남은 본문을 찾는다 (댓글이 본문보다 훨씬 긴 페이지)", () => {
  assert.deepEqual(lead([piece("첫 화면으로 가는 메뉴"), piece("개발자가 문서를 잘 쓰려면 (example.com)"), piece("8P by 누구"), body, talk]), ["8P by 누구", body.text]);
  // 제목이 h1 이고 사이트 이름이 붙지 않은 경우
  assert.deepEqual(lead([piece("개발자가 문서를 잘 쓰려면", { kind: "heading", level: 1 }), body, talk]), [body.text]);
});

test("제목이 사이트 이름보다 짧아도 찾는다", () => {
  const blocks = [piece("짧은 제목", { kind: "heading", level: 1 }), body, talk];
  assert.deepEqual(leadBlocks(blocks, ["짧은 제목 | 이름이 아주 긴 어떤 사이트"]).map((block) => block.text), [body.text]);
});

test("제목이 고른 상자 안에 있거나 없으면 더하지 않는다 (지금까지와 같다)", () => {
  assert.deepEqual(lead([body, piece("개발자가 문서를 잘 쓰려면", { kind: "heading", level: 1, inRoot: true }), talk]), []);
  assert.deepEqual(lead([body, talk]), []);
  assert.deepEqual(leadBlocks([body, talk], []), []);
});

test("제목과 고른 상자 사이에 글쓴이·날짜 줄이나 링크뿐이면 더하지 않는다", () => {
  const link = piece("다른 글 목록으로 가는 링크 ".repeat(10), { linkChars: 140 });
  assert.deepEqual(lead([piece("개발자가 문서를 잘 쓰려면"), piece("김아무개 · 2026-12-03 · 8분"), link, talk]), []);
});

test("사이트 이름이나, 제목으로 시작할 뿐인 긴 글은 제목 줄이 아니다", () => {
  assert.deepEqual(lead([piece("어떤 사이트", { kind: "heading", level: 1 }), body, talk]), []);
  assert.deepEqual(lead([piece(`개발자가 문서를 잘 쓰려면 ${"무엇을 해야 하는지 적은 긴 글입니다. ".repeat(8)}`), body, talk]), []);
});

// ---------- 댓글 빼기 ----------

const head = (text, level = 2) => piece(text, { kind: "heading", level });
const long = piece("글쓴이가 쓴 본문입니다. ".repeat(20));
const texts = (blocks) => withoutCommentSection(blocks).map((block) => block.text);

test("댓글 묶음의 제목부터 끝까지 뺀다", () => {
  for (const title of ["댓글과 토론", "댓글 12개", "댓글 (3)", "Hacker News 의견들", "12 Comments", "Comments (4)", "Comments", "댓글"]) {
    assert.deepEqual(texts([long, head(title), talk, head("답글의 소제목", 4), talk]), [long.text], title);
  }
});

test("댓글 뒤에 같은 단계의 절이 이어지면 거기서부터는 남긴다", () => {
  assert.deepEqual(texts([long, head("댓글 3개"), talk, head("편집자 덧붙임"), body]), [long.text, "편집자 덧붙임", body.text]);
});

test("글의 한 절일 뿐인 'Comments' 와 'Discussion' 은 남긴다", () => {
  const guide = [long, head("Comments"), body, head("Naming"), body];
  assert.equal(texts(guide).length, guide.length);
  const paper = [long, head("Discussion"), body];
  assert.equal(texts(paper).length, paper.length);
  assert.equal(texts([long, piece("댓글 3개"), body]).length, 3); // 제목이 아닌 줄
});

test("앞에 본문이 거의 없으면 댓글을 남긴다 (토론이 곧 내용인 글)", () => {
  assert.equal(texts([piece("어떻게들 하시나요?"), head("댓글과 토론"), talk, talk]).length, 4);
});

// ---------- 원래 글 ----------

test("제목에 걸린, 다른 사이트로 가는 링크가 원래 글이다", () => {
  const titles = ["새 편집기 focus 공개 | 링크모음"];
  const out = { href: "https://blog.example.com/focus", text: " 새 편집기  Focus 공개 " };
  assert.deepEqual(originalLink([{ href: "https://board.kr/", text: "링크모음" }, out], titles, "board.kr"), { href: out.href, text: "새 편집기 Focus 공개" });
  for (const [why, link] of Object.entries({
    "같은 사이트": { ...out, href: "https://board.kr/topic?id=1" },
    "하위 도메인": { ...out, href: "https://m.board.kr/topic?id=1" },
    "제목의 일부": { ...out, text: "새 편집기" },
    "다른 글자": { ...out, text: "원문 보기" },
    "http 가 아님": { ...out, href: "javascript:alert(1)" },
    "깨진 주소": { ...out, href: "https://%zz" },
  })) assert.equal(originalLink([link], titles, "www.board.kr"), null, why);
});

// ---------- 글쓴이와 발행일 ----------

test("발행일은 적힌 그대로의 날을 쓰고, 알아볼 수 없으면 비운다", () => {
  assert.equal(dayOf("2026-12-01T23:30:00-08:00"), "2026-12-01"); // 시간대를 바꾸지 않는다
  assert.equal(dayOf("2026/3/5"), "2026-03-05");
  assert.equal(dayOf("Dec 1, 2026"), "2026-12-01");
  for (const bad of ["", null, "어제", "1970-01-01", "2026-13-01", "2026-02-31", "3 days ago", "20261201"]) assert.equal(dayOf(bad), "", String(bad));
});

test("구조화된 정보에서 글의 글쓴이와 발행일을 찾는다 (깨진 것은 건너뛴다)", () => {
  const post = { "@type": "BlogPosting", author: [{ name: "김하나" }, "Lee"], datePublished: "2026-12-01" };
  assert.deepEqual(linkedData(["{깨짐", JSON.stringify({ "@graph": [{ "@type": "WebSite", author: "사이트" }, post] })]), { author: "김하나, Lee", published: "2026-12-01" });
  assert.deepEqual(linkedData([JSON.stringify([{ "@type": ["NewsArticle"], author: { name: "https://e.com/u/1" } }])]), { author: "", published: "" });
  assert.deepEqual(linkedData(["null", "3"]), { author: "", published: "" });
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
