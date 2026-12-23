import { test } from "node:test";
import assert from "node:assert/strict";
import { findStray, repairStray } from "../lib/stray.js";

// 답에 섞여 든 다른 나라 말 (lib/stray.js)

const KO = { code: "ko", name: "Korean" };
const pieces = (answer, source = "", code = "ko") => findStray(answer, source, code).map((entry) => entry.piece);

test("쓰는 언어에 없는 글자이고 받은 글에도 없으면 섞여 든 말이다. 앞뒤에 붙은 글자까지 한 조각이다", () => {
  assert.deepEqual(pieces("- 자신만큼 **giỏi한** 엔지니어를 100배 싸게"), ["giỏi한"]);
  assert.deepEqual(pieces("표현의 자유는 그任何时候도 중요하고 очень 크다"), ["그任何时候도", "очень"]);
  assert.deepEqual(pieces("Claude Code와 café, naïve, α 값은 0.5다"), []); // 영어 이름, 프랑스어에서 온 말, 수식
  assert.deepEqual(pieces("베트남 식당 Phở 24와 東京"), ["Phở", "東京"]);
  assert.deepEqual(pieces("베트남 식당 Phở 24와 東京에서", "PHỞ 24 opened in 東京 last year"), []); // 글에 있는 이름
  assert.deepEqual(pieces("The answer is 매우good", "", "en"), ["매우good"]);
  assert.deepEqual(pieces("答えは매우良い", "", "ja"), ["매우"]); // 띄어 쓰지 않는 언어는 그 말만
  assert.deepEqual(pieces("뭐든 очень", "", "xx"), []); // 모르는 언어는 보지 않는다
});

test("인용과 코드 블록은 보지 않는다", () => {
  assert.deepEqual(pieces("> 原文の文\n```\n// 注釈\n```\n본문 注"), ["注"]);
});

const LINE = "- **지능은 비용 구조를 바꾼다**: 저자는 AI가 자신만큼 giỏi한 엔지니어를 100배 싸게 쓰게 한다고 본다.";
const repair = (answer, ask) => repairStray(answer, { source: "too late", language: KO, ask });

test("섞인 조각만 다시 쓰게 하고 그 자리에 넣는다", async () => {
  const sent = [];
  const answer = `## 인사이트\r\n${LINE}\r\n- 멀쩡한 줄\n- 모델이现在已经 뒤처졌고 2배очень 크다`;
  const result = await repair(answer, async (messages) => {
    sent.push(messages);
    return "1. 뛰어난\n2. 모델이 이미\n3. 2배 아주\n";
  });
  assert.equal(result, `## 인사이트\r\n${LINE.replace("giỏi한", "뛰어난")}\r\n- 멀쩡한 줄\n- 모델이 이미 뒤처졌고 2배 아주 크다`);
  assert.equal(sent.length, 1);
  assert.match(sent[0][0].content, /written in Korean/);
  assert.equal(
    sent[0][1].content,
    `1. ${LINE}\nBroken: giỏi한\n\n2. - 모델이现在已经 뒤처졌고 2배очень 크다\nBroken: 모델이现在已经\n\n3. - 모델이现在已经 뒤처졌고 2배очень 크다\nBroken: 2배очень`,
  );
});

test("섞인 것이 없으면 모델을 부르지 않는다. 답 전체가 다른 언어일 때도 부르지 않는다", async () => {
  const never = async () => assert.fail("부르지 않아야 한다");
  assert.equal(await repair("- 멀쩡한 줄", never), "- 멀쩡한 줄");
  const foreign = Array.from({ length: 13 }, () => "- これは日本語です").join("\n");
  assert.equal(await repair(foreign, never), foreign);
});

test("다시 쓴 조각을 믿을 수 없으면 그대로 둔다", async () => {
  for (const reply of ["", "뛰어난", "1. giỏi한", "1. 매우 очень", "1. **뛰어난**", "1. 뜻: 뛰어난", "1. 3배 뛰어난", `1. ${"길게 ".repeat(20)}`, "2. 뛰어난"]) {
    assert.equal(await repair(LINE, async () => reply), LINE, reply);
  }
  assert.equal(await repair(LINE, async () => { throw new Error("서버 꺼짐"); }), LINE);
  // 하나를 못 고쳐도 나머지는 고친다
  assert.equal(await repair("очень 크고 非常に 좋다", async () => "1. очень\n2. 매우"), "очень 크고 매우 좋다");
});
