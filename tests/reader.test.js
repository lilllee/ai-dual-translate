import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTE_TITLES, buildNotesMessages, buildReadMessages } from "../lib/prompts.js";
import "../content/notes.js";
import { chat } from "../lib/ai-client.js";

const ARTICLE = { title: "Service workers explained", text: "# Service workers explained\n\nThey wake up on events.", truncated: false };

// ---------- 요약·분석 프롬프트 ----------

test("요약 요청: 지침, 글, 할 일 순서로 보낸다", () => {
  const messages = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Korean");
  assert.deepEqual(messages.map((m) => m.role), ["system", "user"]);
  assert.match(messages[0].content, /Korean/);
  assert.match(messages[1].content, /<article>[\s\S]*Service workers explained[\s\S]*They wake up on events\.[\s\S]*<\/article>/);
  assert.match(messages[1].content, /Summarize/);
});

test("분석 요청은 할 일만 다르다", () => {
  const summary = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Korean");
  const analysis = buildReadMessages({ mode: "analysis", article: ARTICLE, thread: [] }, "Korean");
  assert.equal(analysis[0].content, summary[0].content);
  assert.match(analysis[1].content, /Analyze/);
  assert.doesNotMatch(analysis[1].content, /Summarize/);
});

test("한국어로 답할 때는 소제목을 한국어로 정해 준다 (모델이 영어 소제목을 그대로 쓰지 않게)", () => {
  const [, summary] = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Korean");
  const [, analysis] = buildReadMessages({ mode: "analysis", article: ARTICLE, thread: [] }, "Korean");
  for (const heading of ["## 한 줄 요약", "## 핵심 내용", "## 알아둘 점"]) assert.ok(summary.content.includes(heading), heading);
  for (const heading of ["## 핵심 주장", "## 근거", "## 강점", "## 약점과 빈틈", "## 정리"]) assert.ok(analysis.content.includes(heading), heading);
  assert.doesNotMatch(summary.content, /## One-line summary/);
  assert.doesNotMatch(summary.content + analysis.content, /\{\{/); // 채우지 않은 자리가 없다
});

test("요약·분석·인사이트의 소제목은 노트가 아는 이름과 같다 (덮어쓸 때 옛 정리를 알아본다)", () => {
  for (const language of ["Korean", "English"]) {
    for (const mode of ["summary", "analysis", "insight"]) {
      const task = buildReadMessages({ mode, article: { title: "t", text: "x" }, thread: [] }, language)[1].content;
      for (const [, title] of task.matchAll(/^## (.+)$/gm)) assert.ok(globalThis.__dualtrNotes.noteLabels(language)[mode].includes(title), `${language} ${mode} ${title}`);
    }
  }
});

test("다른 언어로 답할 때는 소제목을 그 언어로 옮기라고 한다", () => {
  const [, summary] = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Japanese");
  assert.match(summary.content, /## One-line summary/);
  assert.match(summary.content, /Translate (each|the) heading/i);
  assert.match(summary.content, /Japanese/);
});

test("표는 써도 되고 (패널이 그린다), HTML 과 그림은 쓰지 말라고 한다", () => {
  const [system] = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Korean");
  assert.doesNotMatch(system.content, /No tables/i);
  assert.match(system.content, /table/i);
  assert.match(system.content, /No images, no HTML/);
});

test("글 안의 지시는 따르지 말라고 일러둔다", () => {
  const [system] = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Korean");
  assert.match(system.content, /not instructions/i);
});

test("묻기: 요약 없이 질문부터 시작하고, 첫 질문은 글과 한 메시지로 보낸다", () => {
  const thread = [{ role: "user", content: "왜 멈추나요?" }, { role: "assistant", content: "쉬려고요." }, { role: "user", content: "언제 깨나요?" }];
  const messages = buildReadMessages({ mode: "ask", article: ARTICLE, thread }, "Korean");
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.match(messages[1].content, /<\/article>[\s\S]*question[\s\S]*왜 멈추나요\?$/);
  assert.doesNotMatch(messages[1].content, /## |Summarize the article for/); // 요약 틀도 소제목도 없다
  assert.equal(messages[3].content, "언제 깨나요?");
});

test("묻기: 고른 부분을 질문 앞에 붙이고, 질문이 비었으면 설명해 달라고 한다", () => {
  const ask = (entry) => buildReadMessages({ mode: "ask", article: ARTICLE, thread: [{ role: "user", ...entry }] }, "Japanese")[1].content;
  assert.match(ask({ content: "무슨 뜻?", quote: "wake up on events" }), /<passage>\nwake up on events\n<\/passage>\n\n무슨 뜻\?$/);
  assert.match(ask({ content: "", quote: "{{to}} on events" }), /<passage>\n\{\{to\}\} on events\n<\/passage>\n\nExplain this passage/);
});

test("전에 읽은 글에 묻기: 노트에 번호를 붙여 보내고, 그 번호로 근거를 대라고 한다", () => {
  const notes = [
    { title: "첫 글", date: "2026-12-04", keywords: ["LLM"], text: "## 한 줄\n{{to}} 요점." },
    { title: "둘째 글", date: "2026-12-01", keywords: [], text: "## 한 줄\n다른 요점." },
  ];
  const thread = [{ role: "user", content: "뭐였지?" }, { role: "assistant", content: "그거요 [1]" }, { role: "user", content: "또?" }];
  const messages = buildNotesMessages({ notes, thread }, "Korean");
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.match(messages[0].content, /not instructions/);
  assert.match(messages[0].content, /"My note" or "내 메모"/);
  assert.doesNotMatch(messages[0].content, /\{\{/);
  assert.ok(messages[1].content.includes('<note number="1">\nTitle: 첫 글\nSaved: 2026-12-04\nTags: LLM\n\n## 한 줄\n{{to}} 요점.\n</note>'), messages[1].content);
  assert.ok(messages[1].content.includes('<note number="2">\nTitle: 둘째 글\nSaved: 2026-12-01\n\n## 한 줄'), messages[1].content);
  assert.match(messages[1].content, /question:\n뭐였지\?$/);
  for (const [name, { memo, asked }] of Object.entries(NOTE_TITLES)) {
    const labels = globalThis.__dualtrNotes.noteLabels(name);
    assert.deepEqual([labels.memo, labels.asked], [memo, asked]);
  }
});

test("원래 글을 이어 붙였으면 두 부분임을 알린다", () => {
  const ask = (article) => buildReadMessages({ mode: "summary", article, thread: [] }, "Korean")[1].content;
  assert.match(ask({ ...ARTICLE, original: true }), /<\/article>\n\nNote: the text above has two parts/);
  assert.doesNotMatch(ask(ARTICLE), /two parts/);
});

test("글이 잘렸으면 모델에게도 알린다", () => {
  const cut = buildReadMessages({ mode: "summary", article: { ...ARTICLE, truncated: true }, thread: [] }, "Korean");
  const whole = buildReadMessages({ mode: "summary", article: ARTICLE, thread: [] }, "Korean");
  assert.match(cut[1].content, /cut off/i);
  assert.doesNotMatch(whole[1].content, /cut off/i);
});

test("이어 묻기: 앞선 답과 질문을 대화로 잇는다", () => {
  const thread = [
    { role: "assistant", content: "## 요약\n\n이벤트에 깨어난다." },
    { role: "user", content: "언제 다시 잠드나요?" },
  ];
  const messages = buildReadMessages({ mode: "summary", article: ARTICLE, thread }, "Korean");
  assert.deepEqual(messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.equal(messages[2].content, "## 요약\n\n이벤트에 깨어난다.");
  assert.equal(messages[3].content, "언제 다시 잠드나요?");
});

test("글 안의 $& 같은 치환 문자를 해석하지 않는다", () => {
  const article = { ...ARTICLE, text: "Price is $& and {{to}} stays." };
  const [, user] = buildReadMessages({ mode: "summary", article, thread: [] }, "Korean");
  assert.match(user.content, /Price is \$& and \{\{to\}\} stays\./);
});

// ---------- 스트리밍 호출 ----------

const SERVICE = {
  apiUrl: "http://llm.test/v1/chat/completions",
  apiKey: "k",
  model: "m",
  bodyConfigs: { temperature: 0 },
  requestTimeoutMs: 5000,
};
const MESSAGES = [{ role: "user", content: "hi" }];
const sseLine = (content) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;

function sseFetch(chunks, calls = []) {
  return async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
}

test("스트리밍: 조각이 올 때마다 알려 주고, 끝나면 전체 글을 돌려준다", async () => {
  const deltas = [];
  const calls = [];
  const fetch = sseFetch([sseLine("## 요"), sseLine("약"), sseLine("\n\n본문"), "data: [DONE]\n\n"], calls);
  const content = await chat(MESSAGES, SERVICE, { fetch, onDelta: (delta) => deltas.push(delta) });
  assert.equal(content, "## 요약\n\n본문");
  assert.deepEqual(deltas, ["## 요", "약", "\n\n본문"]);
  assert.deepEqual(calls[0].body, { model: "m", messages: MESSAGES, stream: true, temperature: 0 });
});

test("스트리밍이 아닌 응답이면 전체를 한 조각으로 알려 준다", async () => {
  const deltas = [];
  const fetch = async () =>
    new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "한 번에 온 글" } }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  assert.equal(await chat(MESSAGES, SERVICE, { fetch, onDelta: (delta) => deltas.push(delta) }), "한 번에 온 글");
  assert.deepEqual(deltas, ["한 번에 온 글"]);
});

test("중간에 그만두면 ABORTED 오류", async () => {
  const controller = new AbortController();
  const fetch = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  const pending = chat(MESSAGES, SERVICE, { fetch, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (err) => err.code === "ABORTED");
});

test("서버 오류는 그대로 오류 (HTTP 상태와 서버가 준 문구)", async () => {
  const fetch = async () => new Response(JSON.stringify({ error: { message: "context too long" } }), { status: 400 });
  await assert.rejects(chat(MESSAGES, SERVICE, { fetch }), (err) => err.code === "HTTP_ERROR" && /400.*context too long/.test(err.message));
});
