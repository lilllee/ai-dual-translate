import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMessages } from "../lib/prompts.js";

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
