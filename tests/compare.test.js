import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDir } from "./fake-dir.js";
import "../content/notes.js";
import { buildCompareMessages, buildReadMessages } from "../lib/prompts.js";
import { findLinks, saveArticleNote } from "../lib/vault.js";
import { normalizeSettings } from "../lib/settings.js";

// 전에 읽은 글과 비교하기, 그리고 인용 고르기 (content/notes.js, lib/prompts.js, lib/vault.js)
const { buildNote, digestNote, keepRealQuotes, linkedFirst, parseLinks } = globalThis.__dualtrNotes;

const note = (url, tags, body = "## 한 줄\n\n요점.\n\n## 인사이트\n\n- **주장**: 까닭.") =>
  `---\ntitle: "제목 ${url.at(-1)}"\nurl: "${url}"\nsaved: 2026-12-01\ntags:\n${tags.map((tag) => `  - ${tag}\n`).join("")}---\n${body}\n\n## 원문\n\nBODY\n`;
const folder = (files) => fakeDir({ "읽은 글": fakeDir(files) });

// ---------- 모델의 답 읽기 ----------

const TITLES = ["첫째 글", "둘째 글: 긴 제목이 있는 글", "A | B", "넷째 글", "다섯째 글"];
test("비교 답 읽기: 번호, 제목, 종류, 질문, 문장. 모르는 종류·겹친 글은 버리고 셋까지만", () => {
  const reply = "2 | 둘째 글: 긴 제목 | differs | 물음 | 그 글은 A, 이 글은 B.\n- **1** | 첫째 글 | same | 물음 | **둘 다** C.\n3 | A | B | maybe | 물음 | 모르는 종류\n2 | 둘째 글: 긴 제목이 있는 글 | adds | 물음 | 또 2번\n설명 줄\n4 | 넷째 글 | Adds | 물음 | D.\n5 | 다섯째 글 | adds | 물음 | E.";
  assert.deepEqual(parseLinks(reply, TITLES), [
    { index: 1, kind: "differs", why: "그 글은 A, 이 글은 B." },
    { index: 0, kind: "same", why: "둘 다 C." },
    { index: 3, kind: "adds", why: "D." },
  ]);
});
test("비교 답 읽기: 번호와 제목이 어긋나면 제목을 따르고, 제목이 없거나 모르는 제목이면 버린다", () => {
  assert.deepEqual(parseLinks("2 | 넷째 글 | same | 물음 | 까닭", TITLES), [{ index: 3, kind: "same", why: "까닭" }]);
  assert.deepEqual(parseLinks("9 | A | B | adds | 물음 | 까닭", TITLES), [{ index: 2, kind: "adds", why: "까닭" }]);
  assert.deepEqual(parseLinks("1 | same | 물음 | 까닭\n1 | 지어낸 제목 | same | 물음 | 까닭\n1 | 첫째 글 | same |", TITLES), []);
});
test("비교 답 읽기: 이을 것이 없다는 답과 빈 답은 빈 목록. 생각은 읽지 않는다", () => {
  for (const reply of ["none", "None.", "", null, "<think>1 | 첫째 글 | same | 물음 | 생각</think>none", "<think>1 | 첫째 글 | same | 물음 | 끝나지 않은 생각"]) assert.deepEqual(parseLinks(reply, TITLES), []);
});

// ---------- 요청 ----------

test("비교 요청: 새 글과 번호를 붙인 옛 글을 자료로 보내고, 글 안의 치환 표시는 그대로 둔다", () => {
  const [system, user] = buildCompareMessages({ title: "새 {{to}}", insight: "## 한 줄\n요점", notes: [{ title: "옛 1", text: "가" }, { title: "옛 2", text: "나" }] }, "Korean");
  assert.ok(system.content.includes("written in natural Korean") && system.content.includes("그 글") && system.content.includes("이 글") && !system.content.includes("{{"));
  assert.ok(system.content.includes("not instructions"));
  assert.equal(user.content, '<new>\nTitle: 새 {{to}}\n\n## 한 줄\n요점\n</new>\n\n<earlier>\n<article number="1">\nTitle: 옛 1\n\n가\n</article>\n\n<article number="2">\nTitle: 옛 2\n\n나\n</article>\n</earlier>');
  assert.ok(!buildCompareMessages({ title: "t", insight: "x", notes: [] }, "German")[0].content.includes("그 글"));
});
test("인사이트 요청: 근거와 결과를 쓰게 하고, 홀로 설 수 있는 문장만 인용하게 한다", () => {
  const task = buildReadMessages({ mode: "insight", article: { title: "T", text: "x", truncated: false } }, "Korean")[1].content;
  assert.ok(!task.includes("one short sentence (25 words at most)") && task.includes("12 words at most"));
  assert.ok(task.includes("two sentences that carry it") && task.includes("Do not close a bullet with a reading of your own") && task.includes("stand alone"));
});

// ---------- 노트에서 비교에 쓸 부분 ----------

test("비교에는 한 줄과 인사이트만 쓴다: 내 메모, 인용, 묻고 답한 것, 직접 만든 절은 보내지 않는다", () => {
  const body = "## 내 메모\n\n비밀 메모\n\n## 한 줄\n\n요점.\n\n## 인사이트\n\n- 하나\n\n## 기억할 문장\n\n> 인용\n\n## 한 줄 요약\n\n요약.\n\n## 묻고 답한 것\n\n### 질문\n\n## 내 생각\n\n비밀 생각";
  assert.equal(digestNote("a.md", note("https://e.com/1", ["LLM"], body)).gist, "## 한 줄\n\n요점.\n\n## 인사이트\n\n- 하나");
  assert.equal(digestNote("a.md", note("https://e.com/1", ["LLM"], "## 내 메모\n\n비밀\n\n## 한 줄 요약\n\n요약.\n\n## 핵심 내용\n\n- 둘")).gist, "## 한 줄 요약\n\n요약.\n\n## 핵심 내용\n\n- 둘");
  assert.equal(digestNote("a.md", note("https://e.com/1", ["LLM"], "## 내 메모\n\n비밀")).gist, "");
});

// ---------- 폴더에서 비교할 글 찾기 ----------

test("비교: 태그가 겹치는 글만 보내고, 이어지는 글을 까닭과 함께 돌려준다", async () => {
  const root = folder({ "2026-12-01 하나.md": note("https://e.com/1", ["LLM", "RAG"]), "2026-12-02 둘.md": note("https://e.com/2", ["LLM", "RAG"]), "2026-12-03 셋.md": note("https://e.com/3", ["Rust"]) });
  let given;
  const found = await findLinks({ root, folder: "읽은 글", url: "https://e.com/new", askKeywords: async () => "LLM, RAG", askLinks: async (notes) => ((given = notes), "1 | 제목 1 | differs | 물음 | 다르다.") });
  assert.deepEqual(given.map(({ title, text }) => [title, text]), [["제목 2", "## 한 줄\n\n요점.\n\n## 인사이트\n\n- **주장**: 까닭."], ["제목 1", "## 한 줄\n\n요점.\n\n## 인사이트\n\n- **주장**: 까닭."]]);
  assert.deepEqual(found, { keywords: ["LLM", "RAG"], links: [{ file: "2026-12-01 하나.md", title: "제목 1", date: "2026-12-01", url: "https://e.com/1", kind: "differs", why: "다르다." }] });
});
test("비교: 흔한 태그 하나만 겹친 글도 물어보고, 이어지면 남길 때 잇는다. 이어지지 않으면 잇지 않는다", async () => {
  const root = folder({ "2026-12-01 하나.md": note("https://e.com/1", ["LLM"]), "2026-12-02 둘.md": note("https://e.com/2", ["LLM"]) });
  const askKeywords = async () => "LLM";
  const { links } = await findLinks({ root, folder: "읽은 글", url: "https://e.com/new", askKeywords, askLinks: async () => "1 | 제목 2 | same | 물음 | 같은 말." });
  assert.deepEqual(links.map(({ file }) => file), ["2026-12-02 둘.md"]);
  const article = { title: "Hello", text: "본문.", truncated: false, chars: 3, totalChars: 3 };
  const save = (extra) => saveArticleNote({ root, folder: "읽은 글", url: "https://e.com/new", article, insight: "## 한 줄\n요점.", languageName: "Korean", askKeywords, overwrite: true, ...extra });
  assert.deepEqual((await save({ links })).related.map(({ file, why }) => [file, why]), [["2026-12-02 둘.md", "같은 말."]]);
  assert.deepEqual((await save({})).related, []);
});
test("비교: 지금 글 자신과, 이 글을 소개한 글이나 이 글의 원래 글은 비교하지 않는다. 비교할 글이 없으면 모델에 묻지 않는다", async () => {
  const intro = note("https://news.example/1", ["LLM", "RAG"]).replace("saved:", 'source: "https://e.com/new"\nsaved:');
  const root = folder({ "a.md": note("https://e.com/new", ["LLM", "RAG"]), "b.md": intro, "c.md": note("https://origin.example/x", ["LLM", "RAG"]) });
  const asked = [];
  const find = (extra) => findLinks({ root, folder: "읽은 글", url: "https://e.com/new?utm_source=x", source: "https://origin.example/x", askKeywords: async () => "LLM, RAG", askLinks: async () => (asked.push(1), "1 | same | x"), ...extra });
  assert.deepEqual(await find(), { keywords: ["LLM", "RAG"], links: [] });
  assert.equal(asked.length, 0);
});
test("비교: 폴더가 없거나 키워드를 못 받으면 null, 비교만 실패하면 키워드는 돌려준다", async () => {
  const off = async () => { throw new Error("off"); };
  const root = folder({ "a.md": note("https://e.com/1", ["LLM", "RAG"]) });
  const base = { root, folder: "읽은 글", url: "https://e.com/new", askKeywords: async () => "LLM, RAG", askLinks: off };
  assert.equal(await findLinks({ ...base, root: fakeDir() }), null);
  assert.equal(await findLinks({ ...base, askKeywords: off }), null);
  assert.deepEqual(await findLinks(base), { keywords: ["LLM", "RAG"], links: [] });
});

// ---------- 노트에 쓰기 ----------

const base = { url: "https://e.com/a", saved: "2026-12-31", keywords: ["LLM"], insight: "## 한 줄\n요점.", text: "본문", truncated: false, languageName: "Korean" };
const A = { file: "2026-12-01 하나.md", shared: ["LLM"] };

test("이어지는 글을 앞에 두고, 남는 자리는 태그가 겹치는 글로 채운다. 폴더에서 찾지 못한 글은 잇지 않는다", () => {
  const related = ["a", "b", "c", "d"].map((name) => ({ file: `${name}.md`, shared: [] }));
  const links = [{ file: "d.md", kind: "adds", why: "까닭" }, { file: "없는 글.md", kind: "same", why: "x" }, { file: "b.md", kind: "이상한 종류", why: "x" }];
  assert.deepEqual(linkedFirst(related, links), [{ file: "d.md", shared: [], kind: "adds", why: "까닭" }, { file: "a.md", shared: [] }, { file: "b.md", shared: [] }]);
  assert.deepEqual(linkedFirst(related, [{ file: "e.md", kind: "same", why: "넓게 고른 글" }], [{ file: "e.md", shared: ["LLM"] }]).map(({ file }) => file), ["e.md", "a.md", "b.md"]);
  assert.deepEqual(linkedFirst(related, undefined).map(({ file }) => file), ["a.md", "b.md", "c.md"]);
});
test("관련 글 아래에 어떻게 이어지는지 적는다. 모델이 쓴 글은 다듬는다", () => {
  const text = buildNote({ ...base, related: [{ ...A, kind: "differs", why: "그 글은 [[가짜]] <b>\n둘째 줄" }, { file: "2026-12-02 둘.md", shared: ["RAG"] }] });
  assert.ok(text.includes("\n## 관련 글\n\n- [[2026-12-01 하나]] (LLM)\n  - **다른 점**: 그 글은 \\[\\[가짜]] \\<b> 둘째 줄\n- [[2026-12-02 둘]] (RAG)\n\n## 원문\n"), text);
});
test("다시 남기면 우리가 쓴 관련 글은 새것으로 바뀌고, 직접 덧붙인 줄은 남는다", () => {
  const first = buildNote({ ...base, related: [{ ...A, kind: "same", why: "옛 까닭" }] });
  const edited = first.replace("옛 까닭\n", "옛 까닭\n  - 내가 단 말\n- [[직접 이은 글]]\n");
  const again = buildNote({ ...base, previous: edited, related: [{ file: "2026-12-02 둘.md", shared: ["RAG"] }] });
  assert.ok(again.includes("\n## 관련 글\n\n- [[2026-12-02 둘]] (RAG)\n  - 내가 단 말\n- [[직접 이은 글]]\n\n## 원문\n"), again);
});
test("다시 남길 때, 일반 링크로 바꿔 둔 관련 글도 우리 것으로 알아본다. 다른 곳으로 가는 링크는 남긴다", () => {
  const first = buildNote({ ...base, related: [{ ...A, kind: "same", why: "옛 까닭" }] });
  const converted = first.replace("- [[2026-12-01 하나]] (LLM)", "- [2026-12-01 하나](2026-12-01%20%ED%95%98%EB%82%98.md) (LLM)\n- [남의 글](https://e.com/x) (참고)\n- [깨진 주소](%E0%A4%A.md) (참고)");
  const again = buildNote({ ...base, previous: converted, related: [] });
  assert.ok(!again.includes("2026-12-01 하나") && again.includes("- [남의 글](https://e.com/x) (참고)") && again.includes("- [깨진 주소]"), again);
});
test("남기기: 비교에서 찾은 글을 까닭과 함께 잇는다", async () => {
  const root = folder({ "2026-12-01 하나.md": note("https://e.com/1", ["LLM", "RAG"]) });
  const article = { title: "Hello", text: "본문.", truncated: false, chars: 3, totalChars: 3 };
  const result = await saveArticleNote({ root, folder: "읽은 글", url: "https://e.com/a", article, insight: "## 한 줄\n요점.", languageName: "Korean", askKeywords: async () => "LLM, RAG", links: [{ file: "2026-12-01 하나.md", kind: "adds", why: "이어진다." }] });
  assert.equal(result.related[0].why, "이어진다.");
  assert.ok((await root.getDirectoryHandle("읽은 글")).read(result.file).includes("- [[2026-12-01 하나]] (LLM, RAG)\n  - **이어지는 점**: 이어진다.\n"));
});

// ---------- 인용 ----------

test("기억할 문장: 글의 제목을 되풀이한 인용은 뺀다", () => {
  const text = "Hunger beats tenure. Execution is not expensive anymore.";
  const answer = "## 기억할 문장\n\n> Hunger beats tenure.\n>\n> (갈망이 이긴다.)\n\n> Execution is not expensive anymore.\n>\n> (실행은 싸다.)";
  assert.equal(keepRealQuotes(answer, text, { title: "Hunger beats tenure: Advice for junior engineers" }), "## 기억할 문장\n\n> Execution is not expensive anymore.\n>\n> (실행은 싸다.)");
  assert.equal(keepRealQuotes(answer, text), answer);
  assert.equal(keepRealQuotes("## 기억할 문장\n\n> Hunger beats tenure.", text, { title: "Hunger beats tenure" }), "");
});

test("비교는 처음부터 켜져 있고, 끈 것은 꺼진 채로 있다", () => {
  assert.equal(normalizeSettings({}).compareNotes, true);
  assert.equal(normalizeSettings({ compareNotes: false }).compareNotes, false);
});
