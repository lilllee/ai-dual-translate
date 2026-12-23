import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeDir } from "./fake-dir.js";
import { findSaved, readNotes, saveArticleNote, scanNotes, writeFile } from "../lib/vault.js";

// 폴더에 노트 쓰기 (lib/vault.js). 진짜 폴더 대신 메모리 안의 가짜 폴더(tests/fake-dir.js)를 쓴다.

const article = { title: "Hello", text: "본문.", truncated: false, chars: 3, totalChars: 3 };
const base = (root, extra = {}) => ({ root, folder: "읽은 글", url: "https://e.com/a", article, insight: "## 한 줄\n요점.",
  languageName: "Korean", now: new Date(2026, 11, 4), askKeywords: async () => "LLM, RAG", ...extra });
const ours = (url, keywords) => `---\nurl: ${JSON.stringify(url)}\nsaved: 2026-12-01\ntags:\n${keywords.map((k) => `  - ${k}\n`).join("")}---\nx\n`;
// 처음 형식: 키워드가 본문 첫 줄의 링크였다.
const oldStyle = (url, keywords) => `---\nurl: ${JSON.stringify(url)}\nsaved: 2026-12-01\n---\n키워드: ${keywords.map((k) => `[[${k}]]`).join(", ")}\n\nx\n`;

test("새 글: 하위 폴더를 만들고 노트를 쓴다", async () => {
  const root = fakeDir();
  const result = await saveArticleNote(base(root));
  assert.deepEqual(result, { ok: true, file: "2026-12-04 Hello.md", keywords: ["LLM", "RAG"], keywordsFailed: false, related: [] });
  const note = (await root.getDirectoryHandle("읽은 글")).read("2026-12-04 Hello.md");
  assert.ok(note.startsWith('---\ntitle: "Hello"\nurl: "https://e.com/a"\nsaved: 2026-12-04\ntags:\n  - LLM\n  - RAG\n---\n## 한 줄\n'));
});
test("돌려주는 키워드는 노트에 적힌 태그 그대로다", async () => {
  const root = fakeDir();
  const result = await saveArticleNote(base(root, { askKeywords: async () => "AI safety, C++" }));
  assert.deepEqual(result.keywords, ["AI-safety", "Cpp"]);
  assert.ok((await root.getDirectoryHandle("읽은 글")).read(result.file).includes("tags:\n  - AI-safety\n  - Cpp\n---\n"));
});
test("처음 형식으로 남긴 노트의 키워드도 이어 쓴다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "a.md": oldStyle("https://e.com/1", ["AI safety", "LLM"]), "b.md": ours("https://e.com/2", ["AI-safety"]) }) });
  let given;
  const result = await saveArticleNote(base(root, { askKeywords: async (existing) => ((given = existing), "ai safety") }));
  assert.deepEqual(given, ["AI-safety", "LLM"]);
  assert.deepEqual(result.keywords, ["AI-safety"]);
});
test("키워드를 묻는 사이에 같은 이름의 파일이 생겼으면 덮지 않고 다른 이름을 쓴다", async () => {
  const root = fakeDir();
  const dir = await root.getDirectoryHandle("읽은 글", { create: true });
  const askKeywords = async () => {
    // 다른 탭이 그 사이에 같은 제목의 글을 남겼다.
    await writeFile(dir, "2026-12-04 Hello.md", "다른 탭이 남긴 노트");
    return "LLM";
  };
  const result = await saveArticleNote(base(root, { askKeywords }));
  assert.equal(result.file, "2026-12-04 Hello 2.md");
  assert.equal(dir.read("2026-12-04 Hello.md"), "다른 탭이 남긴 노트");
});
test("이미 쌓인 키워드를 많이 쓰인 순으로 모델에 준다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "a.md": ours("https://e.com/1", ["RAG", "LLM"]), "b.md": ours("https://e.com/2", ["LLM"]) }) });
  let given;
  await saveArticleNote(base(root, { askKeywords: async (existing) => ((given = existing), "llm") }));
  assert.deepEqual(given, ["LLM", "RAG"]);
});
test("같은 주소의 노트가 있으면 묻는다 (모델은 부르지 않는다)", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "옛 이름.md": ours("https://e.com/a", ["LLM"]) }) });
  let asked = false;
  const result = await saveArticleNote(base(root, { askKeywords: async () => ((asked = true), "x") }));
  assert.deepEqual(result, { ok: false, code: "EXISTS", file: "옛 이름.md" });
  assert.equal(asked, false);
});
test("덮어쓰기: 그 파일에 다시 쓴다 (새 파일을 만들지 않는다)", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "옛 이름.md": ours("https://e.com/a", ["LLM"]) }) });
  const result = await saveArticleNote(base(root, { overwrite: true }));
  assert.equal(result.file, "옛 이름.md");
  const dir = await root.getDirectoryHandle("읽은 글");
  assert.deepEqual(dir.names(), ["옛 이름.md"]);
  assert.ok(dir.read("옛 이름.md").includes("saved: 2026-12-01\n")); // 처음 남긴 날짜
});
test("덮어쓰기: 메모, 직접 만든 절과 속성, 태그, 끝에 덧붙인 글을 지킨다", async () => {
  const root = fakeDir();
  const first = await saveArticleNote(base(root, { memo: "써먹자", now: new Date(2026, 11, 1) }));
  const dir = await root.getDirectoryHandle("읽은 글");
  const mine = dir.read(first.file)
    .replace("  - RAG\n", "  - RAG\n  - 일/검색\nstatus: 읽음\n")
    .replace("\n## 원문\n", "\n## 내 생각\n\n[[다른 노트]]와 이어진다\n\n## 원문\n") + "\n내가 끝에 붙인 글\n";
  await writeFile(dir, first.file, mine);
  const result = await saveArticleNote(base(root, { overwrite: true, insight: "## 한 줄\n새 요점.", askKeywords: async () => "Rust" }));
  assert.equal(result.file, first.file);
  assert.deepEqual(result.keywords.includes("Rust") && result.keywords.includes("LLM"), true);
  assert.equal(
    dir.read(first.file),
    '---\ntitle: "Hello"\nurl: "https://e.com/a"\nsaved: 2026-12-01\ntags:\n  - LLM\n  - RAG\n  - 일/검색\n  - Rust\nstatus: 읽음\n---\n' +
      "## 내 메모\n\n써먹자\n\n## 한 줄\n새 요점.\n\n## 내 생각\n\n[[다른 노트]]와 이어진다\n\n## 원문\n\n본문.\n\n내가 끝에 붙인 글\n",
  );
});
test("덮어쓰기: 키워드를 못 받으면 있던 태그를 그대로 둔다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "옛.md": ours("https://e.com/a", ["LLM"]) }) });
  const result = await saveArticleNote(base(root, { overwrite: true, askKeywords: async () => { throw new Error("off"); } }));
  assert.equal(result.keywordsFailed, true);
  assert.ok((await root.getDirectoryHandle("읽은 글")).read("옛.md").includes("tags:\n  - LLM\n---\n"));
});
test("덮어쓰기: 있던 노트를 읽지 못하면 덮지 않는다", async () => {
  const text = ours("https://e.com/a", ["LLM"]);
  const dir = fakeDir({ "옛.md": text });
  const getFileHandle = dir.getFileHandle;
  dir.getFileHandle = async (...args) => ({ ...(await getFileHandle(...args)), getFile: async () => { throw new DOMException("busy", "NotReadableError"); } });
  const result = await saveArticleNote(base(fakeDir({ "읽은 글": dir }), { overwrite: true }));
  assert.equal(result.code, "WRITE_FAILED");
  assert.equal(dir.read("옛.md"), text);
});
test("같은 이름의 남의 파일은 덮지 않는다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "2026-12-04 Hello.md": "# 내가 쓴 노트" }) });
  const result = await saveArticleNote(base(root));
  assert.equal(result.file, "2026-12-04 Hello 2.md");
  assert.equal((await root.getDirectoryHandle("읽은 글")).read("2026-12-04 Hello.md"), "# 내가 쓴 노트");
});
test("폴더에 섞인 것(머리말 없는 노트, 하위 폴더, 읽지 못하는 파일)은 건너뛴다", async () => {
  const inner = fakeDir({ "남.md": "# 남", "하위": fakeDir({ "c.md": ours("https://e.com/9", ["숨음"]) }), "깨짐.md": "x", "a.md": ours("https://e.com/1", ["LLM"]) }, { unreadable: ["깨짐.md"] });
  assert.deepEqual(await scanNotes(inner), [{ name: "a.md", url: "https://e.com/1", keywords: ["LLM"] }]);
});
test("물을 때 노트 읽기: 최근 것부터 한도까지 담고, 우리 노트가 아닌 것과 하위 폴더는 읽지 않는다", async () => {
  const note = (n, body) => `---\nurl: "https://e.com/${n}"\nsaved: 2026-12-0${n}\n---\n${body}\n\n## 원문\n\n긴 원문\n`;
  const inner = fakeDir({ "남.md": "# 남", "하위": fakeDir({ "c.md": note(9, "숨음") }), "깨짐.md": "x", "1.md": note(1, "하나"), "3.md": note(3, "셋"), "2.md": note(2, "둘") }, { unreadable: ["깨짐.md"] });
  const root = fakeDir({ "읽은 글": inner });
  const all = await readNotes({ root, folder: "읽은 글", maxChars: 1000 });
  assert.deepEqual([all.total, all.notes.map((n) => n.text)], [3, ["셋", "둘", "하나"]]);
  const some = await readNotes({ root, folder: "읽은 글", maxChars: 5 }); // 제목 한 글자 + 본문
  assert.deepEqual([some.total, some.notes.map((n) => n.text)], [3, ["셋", "둘"]]);
  assert.deepEqual(await readNotes({ root: fakeDir(), folder: "읽은 글", maxChars: 1000 }), { notes: [], total: 0 });
});
test("이미 남긴 글인지 찾기: 폴더가 없으면 조용히 null", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "남.md": "# 남", "깨짐.md": "x", "a.md": ours("https://e.com/1", ["LLM"]) }, { unreadable: ["깨짐.md"] }) });
  assert.deepEqual(await findSaved({ root, folder: "읽은 글", url: "https://e.com/1#h" }), { same: true, date: "2026-12-01" });
  assert.equal(await findSaved({ root, folder: "읽은 글", url: "https://e.com/2" }), null);
  assert.equal(await findSaved({ root: fakeDir(), folder: "읽은 글", url: "https://e.com/1" }), null);
});
test("키워드를 못 받아도 노트는 저장한다", async () => {
  for (const askKeywords of [async () => { throw new Error("서버 꺼짐"); }, async () => "I cannot help with that request, the note seems to be empty."]) {
    const root = fakeDir();
    const result = await saveArticleNote(base(root, { askKeywords }));
    assert.deepEqual(result, { ok: true, file: "2026-12-04 Hello.md", keywords: [], keywordsFailed: true, related: [] });
    assert.ok(!(await root.getDirectoryHandle("읽은 글")).read("2026-12-04 Hello.md").includes("tags:"));
  }
});
test("쓰기: 마무리가 InvalidStateError 로 실패하면 다시 쓴다", async () => {
  const dir = fakeDir({}, { closeFailures: 2 });
  const waits = [];
  await writeFile(dir, "n.md", "내용", { sleep: async (ms) => waits.push(ms) });
  assert.equal(dir.read("n.md"), "내용");
  assert.deepEqual(waits, [300, 600]);
});
test("쓰기: 끝내 실패하면 새로 만든 파일은 지우고, 있던 파일은 그대로 둔다", async () => {
  const fresh = fakeDir({}, { closeError: "InvalidStateError" });
  await assert.rejects(writeFile(fresh, "n.md", "내용", { sleep: async () => {} }), { name: "InvalidStateError" });
  assert.deepEqual(fresh.names(), []);
  const old = fakeDir({ "n.md": "옛 내용" }, { closeError: "InvalidStateError" });
  await assert.rejects(writeFile(old, "n.md", "새 내용", { sleep: async () => {} }));
  assert.equal(old.read("n.md"), "옛 내용");
});
test("쓰기: 마무리는 됐는데 파일이 비어 있으면 다시 쓴다", async () => {
  // "남겼습니다"라고 했는데 노트가 비어 있는 것이 가장 나쁜 실패다.
  const dir = fakeDir({}, { emptyWrites: 1 });
  await writeFile(dir, "n.md", "내용", { sleep: async () => {} });
  assert.equal(dir.read("n.md"), "내용");
  const never = fakeDir({}, { emptyWrites: 99 });
  await assert.rejects(writeFile(never, "n.md", "내용", { sleep: async () => {} }));
  assert.deepEqual(never.names(), []);
});
test("쓰기: 다른 오류는 다시 쓰지 않고 바로 던진다", async () => {
  const dir = fakeDir({}, { closeError: "QuotaExceededError" });
  const waits = [];
  await assert.rejects(writeFile(dir, "n.md", "내용", { sleep: async (ms) => waits.push(ms) }), { name: "QuotaExceededError" });
  assert.deepEqual(waits, []);
});
// (진짜 폴더에서는 권한이 사라지면 지우는 것도 막힌다. 그때 남는 빈 파일은 손쓸 수 없다. 가짜 폴더는 지우기를 막지 않는다.)
test("쓰는 도중 권한이 사라지면 권한 안내로 이어지고, 새로 만든 빈 파일을 지우려 한다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({}, { closeError: "NotAllowedError" }) });
  const result = await saveArticleNote(base(root));
  assert.equal(result.ok, false);
  assert.equal(result.code, "NEEDS_PERMISSION");
  assert.deepEqual((await root.getDirectoryHandle("읽은 글")).names(), []);
});
test("폴더가 사라졌으면 그렇게 알린다", async () => {
  const root = fakeDir();
  root.getDirectoryHandle = async () => { throw new DOMException("gone", "NotFoundError"); };
  assert.equal((await saveArticleNote(base(root))).code, "FOLDER_MISSING");
});
test("같은 글인지는 글 안의 자리(#제목)를 떼고 가린다. 주소로 쓰이는 #/ 는 다른 글이다", async () => {
  const dir = () => fakeDir({ "읽은 글": fakeDir({ "a.md": ours("https://e.com/a", ["LLM"]), "b.md": ours("https://e.com/#/post/1", ["LLM"]) }) });
  assert.equal((await saveArticleNote(base(dir(), { url: "https://e.com/a#intro" }))).code, "EXISTS");
  assert.equal((await saveArticleNote(base(dir(), { url: "https://e.com/#/post/2" }))).ok, true);
});
test("추적 꼬리표가 붙은 주소로 남긴 글도 같은 글로 본다", async () => {
  const dir = () => fakeDir({ "읽은 글": fakeDir({ "a.md": ours("https://e.com/topic?id=1&utm_source=rss&ref=hackertab.dev", ["LLM"]) }) });
  assert.equal((await saveArticleNote(base(dir(), { url: "https://e.com/topic?id=1" }))).code, "EXISTS");
  assert.equal((await saveArticleNote(base(dir(), { url: "https://e.com/topic?id=2&utm_source=rss" }))).ok, true);
});
test("전에 남긴 글 가운데 태그가 겹치는 것을 노트에 잇고 돌려준다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "2026-12-01 A.md": ours("https://e.com/1", ["llm", "eval"]), "2026-12-02 B.md": ours("https://e.com/2", ["Rust"]) }) });
  const result = await saveArticleNote(base(root)); // 이 글의 키워드: LLM, RAG (이미 있는 표기 llm 을 따른다)
  assert.deepEqual(result.related, [{ file: "2026-12-01 A.md", title: "A", date: "2026-12-01", url: "https://e.com/1", shared: ["llm"] }]);
  const note = (await root.getDirectoryHandle("읽은 글")).read(result.file);
  assert.ok(note.includes("\n\n## 관련 글\n\n- [[2026-12-01 A]] (llm)\n\n## 원문\n"), note);
});
test("덮어쓸 때 그 노트 자신은 관련 글이 아니다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "2026-12-01 Hello.md": ours("https://e.com/a", ["LLM"]) }) });
  const result = await saveArticleNote(base(root, { overwrite: true }));
  assert.deepEqual(result.related, []);
  assert.ok(!(await root.getDirectoryHandle("읽은 글")).read(result.file).includes("## 관련 글"));
});
test("키워드를 못 받으면 관련 글도 없다", async () => {
  const root = fakeDir({ "읽은 글": fakeDir({ "2026-12-01 A.md": ours("https://e.com/1", ["LLM"]) }) });
  const result = await saveArticleNote(base(root, { askKeywords: async () => { throw new Error("off"); } }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.related, []);
});
test("내 메모를 노트 맨 앞에 쓴다", async () => {
  const root = fakeDir();
  const result = await saveArticleNote(base(root, { memo: "써먹자" }));
  assert.ok((await root.getDirectoryHandle("읽은 글")).read(result.file).includes("---\n## 내 메모\n\n써먹자\n\n## 한 줄\n"));
});

test("쓰다가 실패하면 쓰던 것을 놓는다 (다음 쓰기가 막히지 않게)", async () => {
  const dir = fakeDir();
  let aborted = 0;
  const getFileHandle = dir.getFileHandle;
  dir.getFileHandle = async (...args) => {
    const handle = await getFileHandle(...args);
    handle.createWritable = async () => ({
      write: async () => { throw new DOMException("disk", "QuotaExceededError"); },
      close: async () => {},
      abort: async () => { aborted++; },
    });
    return handle;
  };
  await assert.rejects(writeFile(dir, "n.md", "내용"), { name: "QuotaExceededError" });
  assert.equal(aborted, 1);
  assert.deepEqual(dir.names(), []);
});
