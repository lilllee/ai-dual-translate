import { test } from "node:test";
import assert from "node:assert/strict";
import { buildKeywordMessages, buildMessages, buildReadMessages } from "../lib/prompts.js";

// 번역 요청에 페이지 제목을 문맥으로 붙인다: 짧은 문단·소제목이 무엇에 관한 글인지 알고 번역되게.

test("제목을 주면 system 메시지에 문맥으로 들어간다", () => {
  const [system, user] = buildMessages(["Keep state somewhere."], "Korean", { title: "Why your extension forgets everything" });
  assert.match(system.content, /Why your extension forgets everything/);
  assert.equal(user.content, "Translate into Korean:\n\nKeep state somewhere."); // 번역할 글에는 섞이지 않는다
});

test("제목이 없으면 문맥 줄을 붙이지 않는다 (제목 없는 요청은 전과 같다)", () => {
  const plain = buildMessages(["Hello."], "Korean");
  for (const title of [undefined, "", "   ", null]) {
    assert.deepEqual(buildMessages(["Hello."], "Korean", { title }), plain);
  }
  assert.doesNotMatch(plain[0].content, /titled/i);
});

test("제목은 번역하지도 답에 넣지도 말라고 알려 준다", () => {
  const [system] = buildMessages(["Hello."], "Korean", { title: "Release notes" });
  const context = system.content.slice(system.content.indexOf("Release notes") - 200);
  assert.match(context, /do not translate|never translate|not to be translated/i);
});

test("제목의 줄바꿈·겹친 공백은 한 칸으로, 너무 길면 잘라서 넣는다", () => {
  const [system] = buildMessages(["Hello."], "Korean", { title: `  Part one\n\n   part two  ${"x".repeat(500)}` });
  assert.match(system.content, /Part one part two x+/);
  const longest = Math.max(...system.content.match(/x+/g).map((run) => run.length));
  assert.ok(longest <= 200, `제목이 ${longest}자까지 들어갔다`);
});

test("제목 안의 치환 표시와 따옴표는 글자 그대로 들어간다", () => {
  const title = 'Using {{to}} and "$&" in templates';
  const [system] = buildMessages(["Hello."], "Korean", { title });
  assert.ok(system.content.includes(title));
});

test("인사이트: 정해 준 소제목 세 개로 시킨다 (한국어)", () => {
  const [, user] = buildReadMessages({ mode: "insight", article: { title: "T", text: "본문", truncated: false } }, "Korean");
  for (const heading of ["## 한 줄", "## 인사이트", "## 기억할 문장"]) assert.ok(user.content.includes(heading), heading);
  // "해 볼 것" 절은 두지 않는다: 빼도 된다고 해도 모델은 절이 있으면 글마다 채운다.
  assert.equal((user.content.match(/^## /gm) ?? []).length, 3, user.content);
  assert.ok(!user.content.includes("해 볼 것"));
  assert.ok(!user.content.includes("{{"));
  assert.ok(user.content.startsWith("<article>\nTitle: T\n\n본문\n</article>"));
});
test("인사이트: 인용은 원문 그대로 적게 하고, 번역할 언어가 아니면 그 언어로 옮긴 것을 붙이게 한다", () => {
  const ask = (language) => buildReadMessages({ mode: "insight", article: { title: "T", text: "x", truncated: false } }, language)[1].content;
  assert.ok(ask("Korean").includes("If a sentence is not in Korean, put its Korean translation on the next line"), ask("Korean"));
  assert.ok(ask("German").includes("If a sentence is not in German, put its German translation on the next line"));
  assert.ok(ask("German").includes("## Worth quoting"));
  assert.ok(ask("Korean").includes("exactly as written"));
});
test("인사이트: 목록에 없는 언어는 영어 소제목을 주고 옮기게 한다", () => {
  const [, user] = buildReadMessages({ mode: "insight", article: { title: "T", text: "x", truncated: false } }, "German");
  assert.ok(user.content.includes("## Insights"));
  assert.ok(user.content.includes("Translate each heading into German"));
});
test("키워드 요청: 기존 키워드와 노트를 자료로 넣는다", () => {
  const [system, user] = buildKeywordMessages({ title: "T {{to}}", insight: "## 한 줄\n요점", existing: ["LLM", "RAG"] });
  assert.ok(system.content.startsWith("You choose index keywords"));
  assert.equal(user.content, "<existing>\nLLM, RAG\n</existing>\n\n<note>\nTitle: T {{to}}\n\n## 한 줄\n요점\n</note>");
});
test("키워드 요청: 기존 키워드가 없으면 (none)", () => {
  assert.ok(buildKeywordMessages({ title: "T", insight: "x" })[1].content.startsWith("<existing>\n(none)\n</existing>"));
});
