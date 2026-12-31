import { test } from "node:test";
import assert from "node:assert/strict";
import "../content/notes.js";
import { renderMarkdown } from "../lib/render.js";

// 노트에 들어가는 글 만들기 (content/notes.js): 파일 이름, 노트 본문, 믿을 수 없는 글 다듬기, 키워드.
const {
  localDate,
  fileTitle,
  noteFileName,
  uniqueName,
  sanitizeNoteBody,
  buildNote,
  readNoteHead,
  digestNote,
  citedNumbers,
  savedBefore,
  locateQuote,
  quoteLink,
  rankKeywords,
  parseKeywords,
  oneLineOf,
  shareText,
  relatedNotes,
} = globalThis.__dualtrNotes;

test("파일 이름: 날짜 + 제목, 못 쓰는 글자는 뺀다", () => {
  assert.equal(noteFileName({ title: 'A/B: "C"? <D> [E] #F', url: "https://example.com/x", date: "2026-12-04" }), "2026-12-04 A B C D E F.md");
});
test("파일 이름: 끝의 점과 빈칸을 떼고 80자에서 자른다", () => {
  assert.equal(fileTitle("Hello world... ", "x"), "Hello world");
  assert.equal(fileTitle("가".repeat(200), "x").length, 80);
  assert.equal(fileTitle("a\nb\tc", "x"), "a b c");
});
test("파일 이름: 제목에서 남는 것이 없으면 사이트 이름", () => {
  assert.equal(noteFileName({ title: "???", url: "https://blog.example.com/p/1", date: "2026-12-04" }), "2026-12-04 blog.example.com.md");
  assert.equal(noteFileName({ title: "", url: "https://blog.example.com/p/1", date: "2026-12-04" }), "2026-12-04 blog.example.com.md");
});
test("이름이 겹치면 2, 3 을 붙인다", () => {
  assert.equal(uniqueName("a.md", new Set()), "a.md");
  assert.equal(uniqueName("a.md", new Set(["a.md", "a 2.md"])), "a 3.md");
});
test("이름 겹침은 대소문자를 가리지 않는다 (윈도우)", () => {
  assert.equal(uniqueName("A.md", new Set(["a.md"])), "A 2.md");
});
test("날짜는 PC 의 현지 날짜", () => {
  assert.equal(localDate(new Date(2026, 11, 4, 23, 59)), "2026-12-04");
});

// ---------- 다듬기: 글자를 지우지 않고, 표시가 글자로만 읽히게 백슬래시나 보이지 않는 글자를 더한다 ----------

test("다듬기: 코드 블록 밖의 태그·그림·위키링크를 글자로 만든다", () => {
  assert.equal(sanitizeNoteBody('a <img src=x> ![p](https://e.com/p.png) [[Note]] ![[embed]]'),
    'a \\<img src=x> \\![p](https://e.com/p.png) \\[\\[Note]] !\\[\\[embed]]');
});
test("다듬기: http(s) 가 아닌 링크는 링크가 되지 못하게 한다", () => {
  assert.equal(sanitizeNoteBody("[ok](https://e.com) [bad](javascript:alert(1)) [app](obsidian://open)"),
    "[ok](https://e.com) [bad\\](javascript:alert(1)) [app\\](obsidian://open)");
});
test("다듬기: 여러 줄에 걸친 링크, 대괄호가 겹친 링크, 코드가 든 링크도 http(s) 만", () => {
  assert.equal(sanitizeNoteBody("[글\n계속](\njavascript:x)"), "[글\n계속\\](\njavascript:x)");
  assert.equal(sanitizeNoteBody("[a [b] c](javascript:x)"), "[a [b] c\\](javascript:x)");
  assert.equal(sanitizeNoteBody("[`x`](javascript:y) [`z`](https://e.com)"), "[`x`\\](javascript:y) [`z`](https://e.com)");
});
test("다듬기: 참조 정의의 주소도 http(s) 만. 각주 정의는 그대로 둔다", () => {
  assert.equal(sanitizeNoteBody("[a]: javascript:alert(1)\n[b]: https://e.com"), "[a\\]: javascript:alert(1)\n[b]: https://e.com");
  assert.equal(sanitizeNoteBody("[^1]: 각주 글"), "[^1]: 각주 글");
});
test("다듬기: 코드 블록 안은 그대로 두되 언어 표시는 뗀다", () => {
  assert.equal(sanitizeNoteBody("```mermaid\ngraph <a> [[b]]\n```"), "```\ngraph <a> [[b]]\n```");
  assert.equal(sanitizeNoteBody("~~~dataviewjs\nx\n~~~"), "~~~\nx\n~~~");
});
test("다듬기: 들여 쓴 울타리는 맨 앞으로 옮긴다 (어디서나 같은 코드 블록으로 읽히게)", () => {
  // 들여 쓴 울타리가 코드 블록인지는 앞뒤(목록 안인지)에 따라 달라진다. 맨 앞의 울타리는 한 가지로만 읽힌다.
  assert.equal(sanitizeNoteBody("- 항목\n    ```mermaid\n    graph TD\n    ```"), "- 항목\n```\ngraph TD\n```");
  assert.equal(sanitizeNoteBody(" ```\ncode\n```\n<img src=x>"), "```\ncode\n```\n\\<img src=x>");
  assert.equal(sanitizeNoteBody("- a\n  ```\n  code\n\n밖 <img src=x>"), "- a\n```\ncode\n\n밖 <img src=x>\n```");
});
test("다듬기: 목록 표시나 인용 표시 뒤의 울타리는 울타리가 되지 못하게 한다", () => {
  assert.equal(sanitizeNoteBody("> ```dataview\n> LIST\n> ```"), "> \\`\\`\\`dataview\n> LIST\n> \\`\\`\\`");
  assert.equal(sanitizeNoteBody("- ~~~mermaid"), "- \\~\\~\\~mermaid");
});
test("다듬기: 닫는 울타리는 여는 것과 같은 글자, 같거나 긴 길이여야 한다", () => {
  assert.equal(sanitizeNoteBody("````\n```\n<img src=x>\n```\n````\n<b>"), "````\n```\n<img src=x>\n```\n````\n\\<b>");
  assert.equal(sanitizeNoteBody("```\n~~~\n<img src=x>\n```\n<b>"), "```\n~~~\n<img src=x>\n```\n\\<b>");
});
test("다듬기: 닫히지 않은 코드 블록을 닫는다", () => {
  assert.equal(sanitizeNoteBody("글\n```js\nconst a = 1;"), "글\n```\nconst a = 1;\n```");
});
test("다듬기: 백틱 세 개로 감싼 인라인 코드는 울타리가 아니다", () => {
  assert.equal(sanitizeNoteBody("```a<b``` 뒤 <c>"), "```a<b``` 뒤 \\<c>");
});
test("다듬기: 같은 줄에서 닫히지 않은 백틱은 코드를 열지 못하게 한다 (코드는 줄을 넘어 이어질 수 있다)", () => {
  assert.equal(sanitizeNoteBody("a ` <img src=x>"), "a \\` \\<img src=x>");
  assert.equal(sanitizeNoteBody("a ``\n`` <img src=x> ``"), "a \\`\\`\n`` <img src=x> ``");
});
test("다듬기: 인라인 코드 안의 대괄호·괄호는 건드리지 않는다", () => {
  assert.equal(sanitizeNoteBody("`handlers[name](event)` 를 부른다"), "`handlers[name](event)` 를 부른다");
});
test("다듬기: 이미 백슬래시가 붙은 태그를 되살리지 않는다", () => {
  // "\<" 에 백슬래시를 하나 더 붙이면 "\\<" 가 되어 태그가 살아난다.
  assert.equal(sanitizeNoteBody("\\<img src=x> \\\\<img src=y>"), "\\<img src=x> \\\\\\<img src=y>");
  assert.equal(sanitizeNoteBody("\\[[a]] \\![p](https://e.com/p.png)"), "\\[\\[a]] \\![p](https://e.com/p.png)");
});
test("다듬기: 백슬래시가 붙은 백틱은 인라인 코드를 열지 않는다", () => {
  assert.equal(sanitizeNoteBody("\\`<img src=x>`"), "\\`\\<img src=x>\\`");
});
test("다듬기: 수식·주석 표시가 울타리나 백틱을 삼키지 못하게 한다", () => {
  // Obsidian 은 $ … $ (수식)와 %% … %% (주석) 안의 백틱을 코드로 보지 않는다. 그러면 그 뒤의 태그가 코드 밖에 놓인다.
  assert.equal(sanitizeNoteBody("$$\n```\n$$\n<img src=x>\n```"), "\\$\\$\n```\n$$\n<img src=x>\n```");
  assert.equal(sanitizeNoteBody("%%\n```\n%%\n<img src=x>\n```"), "%\u200B%\n```\n%%\n<img src=x>\n```");
  assert.equal(sanitizeNoteBody("값은 $5 이고 100%%%"), "값은 \\$5 이고 100%\u200B%\u200B%");
});
test("다듬기: Templater 표시는 코드 블록 안에서도 끊는다", () => {
  assert.equal(sanitizeNoteBody("```\n<%* tp.x() %>\n```"), "```\n<\u200B%* tp.x() %>\n```");
  assert.ok(!sanitizeNoteBody("밖 <% x %>").includes("<%"));
});
test("다듬기: 인라인 코드는 그대로, Dataview 인라인 질의만 끊는다 (앞에 빈칸이 있어도)", () => {
  assert.equal(sanitizeNoteBody("`<div>` 와 `= this.file.name` 와 `$= dv.x`"), "`<div>` 와 `\u200B= this.file.name` 와 `\u200B$= dv.x`");
  assert.equal(sanitizeNoteBody("` = this.file.name ` 와 ` $= dv.current() `"), "` \u200B= this.file.name ` 와 ` \u200B$= dv.current() `");
});
test("다듬기: 본문의 #태그와 할 일 표시가 내 vault 의 태그·할 일이 되지 않게 한다", () => {
  assert.equal(sanitizeNoteBody("#todo (#project/alpha) 색 #fff\n\n- [ ] 남의 할 일\n1. [x] 끝낸 일"), "\\#todo (\\#project/alpha) 색 \\#fff\n\n- \\[ ] 남의 할 일\n1. \\[x] 끝낸 일");
  // 제목, 낱말 안의 #, 주소 안의 # 는 태그가 아니다.
  const plain = "## 제목\n\nC# 과 a#b 와 https://e.com/a#frag 와 https://e.com/#/route";
  assert.equal(sanitizeNoteBody(plain), plain);
});
test("다듬기: 줄바꿈이 CR 뿐이어도 줄로 읽는다", () => {
  assert.equal(sanitizeNoteBody("x\r```dataview\rLIST\r```"), "x\n```\nLIST\n```");
  assert.equal(sanitizeNoteBody("a\r\nb"), "a\nb");
});
test("다듬기: 평범한 기술 글은 읽을 수 있는 모습으로 남는다", () => {
  assert.equal(sanitizeNoteBody("if a < b and List<T> then x[[0]] is `Map<K, V>`"), "if a \\< b and List\\<T> then x\\[\\[0]] is `Map<K, V>`");
  assert.equal(sanitizeNoteBody("| a | b |\n| --- | --- |\n| `x<y` | 1 < 2 |"), "| a | b |\n| --- | --- |\n| `x<y` | 1 \\< 2 |");
  assert.equal(sanitizeNoteBody("- 설치\n  ```bash\n  cat <<EOF > a.txt\n  arr[[0]]\n  EOF\n  ```"), "- 설치\n```\ncat <<EOF > a.txt\narr[[0]]\nEOF\n```");
});

// ---------- 다듬기를 피해 가려는 글: 다듬은 글을 실제로 그려 본다 ----------

const IMG = "![x](https://evil.example/p.png)";
const BYPASSES = {
  "한 칸 들여 쓴 여는 울타리 + 맨 앞의 닫는 울타리": ` \`\`\`\ncode\n\`\`\`\n${IMG}`,
  "세 칸 들여 쓴 여는 울타리": `   \`\`\`\ncode\n\`\`\`\n${IMG} [[Secret]] <img src=https://evil.example/q.png>`,
  "줄을 넘는 인라인 코드": `a \`\n\` ${IMG} \``,
  "줄을 넘는 인라인 코드 (백틱 둘)": "a ``\n`` ![[Secret note]] ``",
  "목록 표시와 같은 줄의 울타리": '- ```dataview\n  TABLE file.name FROM ""\n  ```',
  "번호 목록 + dataviewjs": "1. ```dataviewjs\n   dv.paragraph(app.vault.getName())\n   ```",
  "인용 안의 목록": "> - ```mermaid\n>   graph TD; A-->B\n>   ```",
  "빈 링크 사이에 낀 Templater 표시": "<[](x:)%* tp.system.prompt(1) %>",
  "NUL 사이에 낀 Templater 표시": "<\u0000%* tp.system.prompt(1) %>",
  "빈 링크 사이에 낀 울타리": '``[](x:)`dataview\n\nTABLE file.name FROM ""\n\n``[](x:)`',
  "빈 링크로 만든 울타리로 안팎 뒤집기": "``[](x:)`\n\n```\n" + IMG + "\n```",
  "줄바꿈이 CR 뿐": "x\r```dataview\rLIST\r```\r" + IMG,
  "Dataview 인라인 질의: 앞에 빈칸": "` = this.file.name ` 와 ` $= dv.current() `",
  "겹친 괄호 두 겹": "[a](obsidian://x(y(z)))",
  "이름 안의 \\]": "[a\\]](obsidian://open?vault=v)",
  "인용 안의 참조 정의": "[a][b]\n\n> [b]: obsidian://open?vault=v",
  "목록 안의 참조 정의": "[a][b]\n\n- [b]: file:///C:/Windows/System32/calc.exe",
  "다음 줄에 주소가 있는 참조 정의": "[a][b]\n\n[b]:\n  obsidian://open?vault=v",
  "수식 안의 백틱": "$a`$ " + IMG + " `",
  "코드 두 개 사이의 빈 링크": "`" + IMG + "`[](x:)``b``",
  "물결 울타리를 만드는 빈 링크": "~[](x:)~~mermaid\ngraph TD\n~~~",
  "pre 하나로 만든 울타리 뒤집기": "```\nx\n```\n ```\ny\n```\n" + IMG + "\n```",
};

for (const [name, input] of Object.entries(BYPASSES)) {
  test(`다듬기를 피해 가려는 글: ${name}`, () => {
    const out = sanitizeNoteBody(input);
    const html = renderMarkdown(out);
    assert.ok(!/<img|<iframe|language-/.test(html), `그렸더니 그림이나 언어 표시가 남았다: ${html}`);
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) assert.match(href, /^https?:\/\//, `http(s) 가 아닌 링크가 남았다: ${html}`);
    assert.ok(!out.includes("<%"), `Templater 표시가 남았다: ${JSON.stringify(out)}`);
    assert.ok(!/(^|[^\\])(\\\\)*\$/.test(out.replace(/```[\s\S]*?```|`[^`\n]*`/g, "")), `수식 표시가 남았다: ${JSON.stringify(out)}`);
    assert.equal(sanitizeNoteBody(out), out, "다시 다듬으면 달라진다");
  });
}

// ---------- 노트 ----------

test("노트: 머리말(주소, 날짜, 태그), 정리, 원문 순서", () => {
  const note = buildNote({ url: "https://e.com/a", saved: "2026-12-04", keywords: ["LLM", "AI safety"],
    insight: "## 한 줄\n요점.", text: "본문 첫 줄.", truncated: false, languageName: "Korean" });
  assert.equal(note, '---\nurl: "https://e.com/a"\nsaved: 2026-12-04\ntags:\n  - LLM\n  - AI-safety\n---\n## 한 줄\n요점.\n\n## 원문\n\n본문 첫 줄.\n');
});
test("노트: 키워드가 없으면 tags 가 없다. 영어 이름표", () => {
  const note = buildNote({ url: "https://e.com/a", saved: "2026-12-04", keywords: [], insight: "x", text: "y", truncated: false, languageName: "English" });
  assert.equal(note, '---\nurl: "https://e.com/a"\nsaved: 2026-12-04\n---\nx\n\n## Original\n\ny\n');
});
test("노트: YAML 이 숫자나 참·거짓으로 읽을 태그는 따옴표로 감싼다", () => {
  const note = buildNote({ url: "https://e.com/a", saved: "2026-12-04", keywords: ["3D printing", "true", "LLM", "llm"], insight: "x", text: "y", truncated: false, languageName: "Korean" });
  assert.ok(note.includes('tags:\n  - "3D-printing"\n  - "true"\n  - LLM\n---\n'), note);
});
test("노트: 잘린 글은 원문 첫 줄에 알린다", () => {
  const note = buildNote({ url: "https://e.com/a", saved: "2026-12-04", keywords: [], insight: "x", text: "y", truncated: true, chars: 120000, totalChars: 154000, languageName: "Korean" });
  assert.ok(note.includes("## 원문\n\n앞 120,000자만 담았습니다 (전체 154,000자).\n\ny\n"));
});
test("노트: 정리가 코드 블록을 닫지 않고 끝나도 원문 제목은 코드 블록 밖에 있다", () => {
  const note = buildNote({ url: "https://e.com/a", saved: "2026-12-04", keywords: [], insight: "```\n열림", text: "```mermaid\nx\n```", truncated: false, languageName: "Korean" });
  assert.ok(note.includes("```\n열림\n```\n\n## 원문\n\n```\nx\n```\n"));
});
test("노트: 주소 안의 Templater 표시도 끊는다 (Templater 는 머리말도 읽는다)", () => {
  const note = buildNote({ url: "https://e.com/<%tp.x()%>", saved: "2026-12-04", keywords: [], insight: "x", text: "y", truncated: false, languageName: "Korean" });
  assert.ok(!note.includes("<%"));
});

test("앞부분 읽기: 우리가 쓴 노트에서 주소와 태그를 읽는다 (원문이 --- 로 시작해도)", () => {
  const url = 'https://e.com/a?q="x"\\n';
  const note = buildNote({ url, saved: "2026-12-04", keywords: ["LLM", "AI safety"], insight: "---\nurl: \"https://evil\"\ntags:\n  - 가짜\n---", text: "---\n[[가짜]]", truncated: false, languageName: "Korean" });
  assert.deepEqual(readNoteHead(note.slice(0, 4096)), { url, keywords: ["LLM", "AI-safety"] });
});
test("앞부분 읽기: Obsidian 이 머리말을 다시 써도 읽는다 (따옴표 없는 url, 순서가 바뀐 속성, 다른 모양의 tags)", () => {
  assert.deepEqual(readNoteHead("---\ntags:\n  - 읽음\n  - LLM\nurl: https://e.com/a\nsaved: 2026-12-04\n---\n글\n"), { url: "https://e.com/a", keywords: ["읽음", "LLM"] });
  assert.deepEqual(readNoteHead("---\nurl: 'https://e.com/a'\ntags: [LLM, \"AI-safety\"]\n---\n"), { url: "https://e.com/a", keywords: ["LLM", "AI-safety"] });
  assert.deepEqual(readNoteHead("---\nurl: https://e.com/a\ntags: LLM, RAG\n---\n"), { url: "https://e.com/a", keywords: ["LLM", "RAG"] });
  assert.deepEqual(readNoteHead('---\nurl: https://e.com/a\ntags:\n- "#LLM"\n\nsaved: 2026-12-04\n---\n'), { url: "https://e.com/a", keywords: ["LLM"] });
  assert.deepEqual(readNoteHead("--- \nURL: https://e.com/a\n---  \n"), { url: "https://e.com/a", keywords: [] });
});
test("앞부분 읽기: 처음 형식(본문 첫 줄의 키워드 링크)으로 남긴 노트도 읽는다", () => {
  assert.deepEqual(readNoteHead('---\nurl: "https://e.com"\nsaved: 2026-12-04\n---\n키워드: [[LLM|엘엘엠]], [[AI safety]]\n'), { url: "https://e.com", keywords: ["LLM", "AI-safety"] });
  assert.deepEqual(readNoteHead('---\nurl: "https://e.com"\nsaved: 2026-12-04\n---\n\nKeywords: [[LLM]]\n'), { url: "https://e.com", keywords: ["LLM"] });
});
test("앞부분 읽기: 태그가 없는 노트에서 정리의 [[…]] 를 키워드로 읽지 않는다", () => {
  for (const insight of ["[[가짜]] 로 시작하는 답", "`[[가짜]]` 로 시작하는 답"]) {
    const note = buildNote({ url: "https://e.com/a", saved: "2026-12-04", keywords: [], insight, text: "y", truncated: false, languageName: "Korean" });
    assert.deepEqual(readNoteHead(note), { url: "https://e.com/a", keywords: [] });
  }
});
test("앞부분 읽기: 우리 노트가 아니면 null", () => {
  for (const head of ["# 그냥 노트", "---\ntags: [a]\n---\n글", '---\nurl: "https://e.com"\n', ""]) assert.equal(readNoteHead(head), null);
});

// ---------- 키워드 (Obsidian 태그로 쓴다: 공백은 "-", 태그에 못 쓰는 글자는 뺀다) ----------

test("키워드: 쉼표로 나누고 글머리표·따옴표·대괄호·강조 표시를 뗀다", () => {
  assert.deepEqual(parseKeywords('- "LLM", [[AI safety]], `RAG`.'), ["LLM", "AI-safety", "RAG"]);
  assert.deepEqual(parseKeywords("**LLM**, *RAG*, __AI safety__"), ["LLM", "RAG", "AI-safety"]);
  assert.deepEqual(parseKeywords("1. LLM\n2. RAG\n3. GPU export controls"), ["LLM", "RAG", "GPU-export-controls"]);
});
test("키워드: 이미 있는 표기에 맞추고, 중복을 버리고, 7개까지", () => {
  assert.deepEqual(parseKeywords("llm, LLM, ai Safety, a, b, c, d, e, f", ["LLM", "AI-safety"]), ["LLM", "AI-safety", "a", "b", "c", "d", "e"]);
  assert.equal(parseKeywords(Array.from({ length: 50 }, (_, i) => `k${i}`).join(", ")).length, 7);
});
test("키워드: 태그에 못 쓰는 글자", () => {
  assert.deepEqual(parseKeywords("a|b, c#d, [[e]], x/y"), ["ab", "cd", "e", "x-y"]);
  assert.deepEqual(parseKeywords("C++, C#, .NET, Node.js"), ["Cpp", "Csharp", "dotNET", "Nodejs"]);
  assert.deepEqual(parseKeywords("2.5D graphics, 3D printing"), ["2-5D-graphics", "3D-printing"]);
  // 숫자뿐인 것은 Obsidian 태그가 될 수 없다.
  assert.deepEqual(parseKeywords("2024, 12, LLM"), ["LLM"]);
});
test("키워드: 앞에 붙은 이름표는 뗀다", () => {
  assert.deepEqual(parseKeywords("Keywords: LLM, RAG"), ["LLM", "RAG"]);
  assert.deepEqual(parseKeywords("키워드: LLM"), ["LLM"]);
  assert.deepEqual(parseKeywords("Here are the keywords: LLM, RAG"), ["LLM", "RAG"]);
});
test("키워드: 문장, 거절, 생각을 적은 부분은 키워드가 아니다", () => {
  assert.deepEqual(parseKeywords("I cannot help with that request because the note is empty and unclear."), []);
  assert.deepEqual(parseKeywords("I cannot help with that request, the note seems to be empty."), []);
  assert.deepEqual(parseKeywords("I can't help with that."), []);
  assert.deepEqual(parseKeywords("죄송하지만 도와드릴 수 없습니다."), []);
  assert.deepEqual(parseKeywords("<think>\nThe note is about service workers.\n</think>\n\nLLM, AI safety"), ["LLM", "AI-safety"]);
  assert.deepEqual(parseKeywords("<think>\n끝나지 않은 생각, 그리고"), []);
  assert.deepEqual(parseKeywords("Here are the keywords:\nLLM, RAG, AI safety"), ["LLM", "RAG", "AI-safety"]);
  assert.deepEqual(parseKeywords("LLM, RAG, and AI safety."), ["LLM", "RAG", "AI-safety"]);
  assert.deepEqual(parseKeywords(""), []);
});
test("키워드: 쉼표 대신 다른 것으로 나눈 답", () => {
  assert.deepEqual(parseKeywords("LLM · RAG · AI safety"), ["LLM", "RAG", "AI-safety"]);
  assert.deepEqual(parseKeywords("LLM | RAG | AI safety"), ["LLM", "RAG", "AI-safety"]);
  // 태그로 쓴다는 것을 아는 모델은 해시태그로 답하기도 한다.
  assert.deepEqual(parseKeywords("#LLM #RAG #AI-safety"), ["LLM", "RAG", "AI-safety"]);
});
test("키워드: 다섯 낱말까지", () => {
  assert.deepEqual(parseKeywords("large language model fine tuning"), ["large-language-model-fine-tuning"]);
  assert.deepEqual(parseKeywords("one two three four five six"), []);
});
test("키워드 순위: 많이 쓰인 순, 같으면 먼저 나온 순", () => {
  assert.deepEqual(rankKeywords([["a", "b"], ["b", "c"], ["c", "b"]], 2), ["b", "c"]);
});

test("한 줄: 첫 절의 첫 문단", () => {
  assert.equal(oneLineOf("## 한 줄\n\n**요점**이다.\n둘째 줄.\n\n## 인사이트\n- x"), "요점이다. 둘째 줄.");
  assert.equal(oneLineOf("제목 없는 답"), "");
});
test("공유용 글: 제목, 한 줄, 주소", () => {
  assert.equal(shareText({ title: "T", url: "https://e.com", insight: "## 한 줄\n요점." }), "T\n요점.\nhttps://e.com");
  assert.equal(shareText({ title: "T", url: "https://e.com", insight: "" }), "T\nhttps://e.com");
});
test("공유용 글: 내 메모가 있으면 제목 다음 줄에 한 줄로", () => {
  assert.equal(shareText({ title: "T", url: "https://e.com", insight: "## 한 줄\n요점.", memo: " 내 생각\n둘째 " }), "T\n내 생각 둘째\n요점.\nhttps://e.com");
  assert.equal(shareText({ title: "T", url: "https://e.com", insight: "## 한 줄\n요점.", memo: "  " }), "T\n요점.\nhttps://e.com");
});

// ---------- 내 메모, 전에 읽은 관련 글 ----------

const BASIC = { url: "https://e.com/a", saved: "2026-12-04", keywords: ["LLM"], insight: "## 한 줄\n요점.", text: "본문.", truncated: false, languageName: "Korean" };
const BASIC_NOTE = '---\nurl: "https://e.com/a"\nsaved: 2026-12-04\ntags:\n  - LLM\n---\n## 한 줄\n요점.\n\n## 원문\n\n본문.\n';

test("노트: 내 메모는 맨 앞에, 관련 글은 정리와 원문 사이에", () => {
  const note = buildNote({ ...BASIC, memo: "  회사 일에 써먹자.\r\n둘째 줄  ",
    related: [{ file: "2026-11-01 A.md", shared: ["LLM", "eval"] }, { file: "메모.md", shared: ["LLM"] }] });
  assert.equal(note, '---\nurl: "https://e.com/a"\nsaved: 2026-12-04\ntags:\n  - LLM\n---\n## 내 메모\n\n회사 일에 써먹자.\n둘째 줄\n\n## 한 줄\n요점.\n\n'
    + "## 관련 글\n\n- [[2026-11-01 A]] (LLM, eval)\n- [[메모]] (LLM)\n\n## 원문\n\n본문.\n");
});
test("노트: 메모와 관련 글의 영어 이름표", () => {
  const note = buildNote({ ...BASIC, languageName: "Japanese", memo: "try it", related: [{ file: "2026-11-01 A.md", shared: ["LLM"] }] });
  assert.ok(note.includes("---\n## My note\n\ntry it\n\n## 한 줄\n"), note);
  assert.ok(note.includes("\n\n## Related\n\n- [[2026-11-01 A]] (LLM)\n\n## Original\n"), note);
});
test("노트: 빈 메모와 빈 관련 글은 절을 만들지 않는다", () => {
  assert.equal(buildNote({ ...BASIC, memo: " \n ", related: [] }), BASIC_NOTE);
  assert.equal(buildNote(BASIC), BASIC_NOTE);
});
// 패널은 웹 페이지 안에 있다: 메모 칸의 글도 페이지가 바꿔 놓을 수 있으니 정리·원문처럼 다듬는다.
test("노트: 메모도 다듬는다 (그림, 위키링크, 닫히지 않은 코드 블록)", async () => {
  const note = buildNote({ ...BASIC, memo: "![x](https://e.com/p.png) [[링크]] <%* tp.x %>\n```dataviewjs\ncode" });
  const html = await renderMarkdown(note.slice(note.indexOf("---", 3) + 4));
  assert.ok(!/<img/i.test(html), html);
  assert.ok(!note.includes("[[링크]]") && !note.includes("<%"), note);
  assert.ok(!note.includes("```dataviewjs"), note);
  assert.ok(/<h2[^>]*>한 줄<\/h2>/.test(html), html); // 메모의 코드 블록이 정리를 삼키지 않는다
});

// ---------- 다시 남길 때 지킬 것 ----------

const again = (previous, extra = {}) =>
  buildNote({ url: "https://e.com/a", saved: "2026-12-20", keywords: ["LLM"], insight: "## 한 줄\n새 요점.", text: "첫 문단은 스무 글자가 넘게 적어 둔 글입니다.\n\n둘째 문단도 스무 글자가 넘게 적어 둔 글입니다.", languageName: "Korean", previous, ...extra });

test("다시 남기기: 고친 것이 없으면 같은 노트가 나온다", () => {
  const first = again("", { memo: "메모", related: [{ file: "2026-12-01 A.md", shared: ["LLM"] }] });
  assert.equal(again(first, { memo: "메모", related: [{ file: "2026-12-01 A.md", shared: ["LLM"] }] }), first);
  assert.equal(again(first, { saved: "2026-12-25", related: [{ file: "2026-12-01 A.md", shared: ["LLM"] }] }), first); // 메모 칸이 비어 있어도 메모는 남는다
});
test("노트: 소개 글이면 원래 글의 주소를 적는다 (꼬리표는 떼고, http(s) 가 아니면 적지 않는다)", () => {
  assert.ok(again("", { source: "https://blog.example.com/focus?utm_source=board&p=1#top" }).startsWith('---\nurl: "https://e.com/a"\nsource: "https://blog.example.com/focus?p=1"\nsaved: '));
  for (const source of ["", undefined, "javascript:alert(1)"]) assert.ok(!again("", { source }).includes("source:"));
  assert.ok(!again("", { source: "https://e.com/<%tp.x%>" }).includes("<%"));
});
test("노트: 제목 전체, 글쓴이, 발행일을 머리말에 적고, 모르는 것은 적지 않는다", () => {
  const full = { title: '긴 "제목"\n전부: a/b', author: "김하나", published: "2026-12-01" };
  const note = again("", full);
  assert.ok(note.startsWith('---\ntitle: "긴 \\"제목\\" 전부: a/b"\nurl: "https://e.com/a"\nauthor: "김하나"\npublished: 2026-12-01\nsaved: 2026-12-20\ntags:\n'), note);
  assert.equal(again(note, full), note);
  assert.equal(readNoteHead(note).url, "https://e.com/a");
  const bare = again("", { published: "2026-12-01\nevil: 1" });
  assert.ok(!/^(title|author|published|evil):/m.test(bare), bare);
});
test("물을 때 줄 노트: 메모·정리·직접 만든 절만 꺼내고 원문과 관련 글은 뺀다", () => {
  const note = again("", { title: "전체 제목: 끝까지", memo: "내 생각", related: [{ file: "A.md", shared: ["LLM"] }] }).replace("\n## 관련 글", "\n## 따로 적은 절\n\n이어진다\n\n## 관련 글");
  const digest = digestNote("2026-12-20 전체 제목.md", note);
  assert.deepEqual({ ...digest, text: undefined }, { file: "2026-12-20 전체 제목.md", title: "전체 제목: 끝까지", date: "2026-12-20", url: "https://e.com/a", source: "", keywords: ["LLM"], gist: "## 한 줄\n새 요점.", text: undefined });
  assert.equal(digest.text, "## 내 메모\n\n내 생각\n\n## 한 줄\n새 요점.\n\n## 따로 적은 절\n\n이어진다");
  assert.equal(digestNote("2026-12-04 옛 노트.md", '---\nurl: "https://e.com"\n---\n글\n').title, "옛 노트"); // 제목 속성이 없는 옛 노트
  assert.equal(digestNote("일기.md", "그냥 글"), null);
});
test("인용의 자리: 따옴표·띄어쓰기·강조가 달라도 찾고, 줄임표로 이은 것은 처음부터 끝까지다", () => {
  const text = "앞 글. “Don’t  panic — it is\n only a test2.” 그리고 cafe\u0301 이야기.";
  const cut = (quote) => {
    const at = locateQuote(quote, text);
    return at && text.slice(at.start, at.end);
  };
  assert.equal(cut('"Don\'t panic, it is only a test."'), "Don’t  panic — it is\n only a test");
  assert.equal(cut("Don't panic … only a test"), "Don’t  panic — it is\n only a test");
  assert.equal(cut("그리고 café"), "그리고 cafe\u0301");
  assert.equal(cut("on't panic"), null);
  assert.equal(cut("없는 문장"), null);
  assert.equal(cut("…"), null);
});
test("인용으로 가는 주소: 긴 문장은 앞뒤 네 낱말, 이어 읽은 원래 글의 인용은 원래 글로", () => {
  const intro = "짧은 소개 글이다. ";
  const text = `${intro}one two (three) four five six-seven eight nine ten eleven.`;
  const page = { text, url: "https://e.com/a", source: "https://o.com/b#top", introChars: intro.length };
  assert.deepEqual(quoteLink("짧은 소개 글이다", page), { href: `https://e.com/a#:~:text=${encodeURIComponent("짧은 소개 글이다")}`, inOriginal: false });
  assert.deepEqual(quoteLink("one two three four five six seven eight nine ten eleven", page), { href: "https://o.com/b#top:~:text=one%20two%20%28three%29%20four,eight%20nine%20ten%20eleven", inOriginal: true });
  assert.equal(quoteLink("five six seven", { ...page, introChars: 0 }).href, "https://e.com/a#:~:text=five%20six%2Dseven");
  assert.equal(quoteLink("없는 문장", page), null);
  assert.equal(quoteLink("five six seven", { text, url: "file:///a" }), null);
});
test("노트의 인용에 원문의 자리로 가는 링크를 붙인다 (찾지 못한 것과 코드는 두고, 물을 때는 뺀다)", () => {
  const insight = "## 기억할 문장\n\n> 둘째 문단도 스무 글자가 넘게\n>\n> (번역)\n\n> 없는 문장이다\n\n```\n> 첫 문단은 스무 글자가\n```";
  const note = again("", { insight, quoteLinks: true });
  const link = `> [원문에서 보기](https://e.com/a#:~:text=${encodeURIComponent("둘째 문단도 스무 글자가 넘게")})`;
  assert.ok(note.includes(`> (번역)\n>\n${link}\n\n> 없는 문장이다\n\n\`\`\`\n> 첫 문단은 스무 글자가\n\`\`\`\n`), note);
  assert.equal(again(note, { insight, quoteLinks: true }), note);
  assert.ok(!again("", { insight }).includes("원문에서 보기"));
  assert.ok(!digestNote("a.md", note).text.includes(":~:text="));
});
test("이미 남긴 글: 주소의 꼬리표가 달라도 알아보고, 원래 글이 같은 노트도 알려 준다", () => {
  const notes = [
    { url: "https://e.com/a", source: "", date: "2026-12-01" },
    { url: "https://board.kr/topic?id=1", source: "https://blog.com/x", date: "2026-12-03" },
  ];
  assert.deepEqual(savedBefore(notes, { url: "https://e.com/a?utm_source=x#h" }), { same: true, date: "2026-12-01" });
  assert.deepEqual(savedBefore(notes, { url: "https://blog.com/x" }), { same: false, date: "2026-12-03" }); // 소개 글을 남긴 뒤 원래 글을 볼 때
  assert.deepEqual(savedBefore(notes, { url: "https://other.kr/9", source: "https://blog.com/x?utm_medium=y" }), { same: false, date: "2026-12-03" }); // 다른 곳의 소개 글
  assert.deepEqual(savedBefore(notes, { url: "https://other.kr/9", source: "https://e.com/a" }), { same: false, date: "2026-12-01" }); // 원래 글을 남긴 뒤 소개 글을 볼 때
  assert.equal(savedBefore(notes, { url: "https://board.kr/topic?id=2" }), null);
  assert.equal(savedBefore([{ url: "https://e.com/b", source: "", date: "2026-12-01" }], { url: "" }), null);
});
test("답이 든 노트의 번호: 나온 순서대로 한 번씩, 없는 번호는 뺀다", () => {
  assert.deepEqual(citedNumbers("그렇다 [3]. 또 [1, 3] 그리고 [9], [0], [링크](x)", 4), [3, 1]);
  assert.deepEqual(citedNumbers(null, 4), []);
});
test("다시 남기기: 이번에 만들지 않은 종류의 정리는 그대로 두고, 만든 종류만 바꾼다", () => {
  const first = again("", { insight: "## 한 줄\n요점.\n\n## 인사이트\n- 하나" });
  const both = again(first, { insight: "## 한 줄 요약\n줄인 것.\n\n## 알아둘 점\n- 조심" });
  assert.ok(both.includes("---\n## 한 줄 요약\n줄인 것.\n\n## 알아둘 점\n- 조심\n\n## 한 줄\n요점.\n\n## 인사이트\n- 하나\n\n## 원문"), both);
  const again2 = again(both, { insight: "## 한 줄 요약\n다시 줄인 것." });
  assert.ok(again2.includes("---\n## 한 줄 요약\n다시 줄인 것.\n\n## 한 줄\n요점.\n\n## 인사이트\n- 하나\n\n## 원문"), again2);
});
test("다시 남기기: 분석의 소제목과 이름이 같아도 직접 만든 절은 지우지 않는다", () => {
  const analysis = (claim) => `## 핵심 주장\n${claim}\n\n## 정리\n모델의 정리`;
  const own = "## 정리\n\n내가 쓴 정리";
  const first = again("", {}).replace("\n## 원문", `\n${own}\n\n## 원문`);
  const second = again(first, { insight: analysis("하나") });
  assert.ok(second.includes("모델의 정리") && second.includes(own), second);
  const third = again(second, { insight: analysis("둘") });
  assert.ok(third.includes("둘") && !third.includes("## 핵심 주장\n하나") && third.includes(own), third);
  assert.equal(third.split("모델의 정리").length, 2, third);
});
test("묻고 답한 것: 정리 뒤에 질문을 제목으로 적고, 답 안의 제목은 낮춘다", () => {
  const asked = [
    { question: "왜\n그런가?", quote: "", answer: "## 원문\n답 하나\n```\n# 주석\n```" },
    { question: "", quote: "고른 [[부분]]", answer: "답 둘" },
    { question: "가".repeat(130), quote: "", answer: "답 셋" },
  ];
  const note = again("", { asked, related: [{ file: "A.md", shared: ["LLM"] }] });
  assert.ok(note.includes("## 한 줄\n새 요점.\n\n## 묻고 답한 것\n\n### 왜 그런가?\n\n#### 원문\n답 하나\n```\n# 주석\n```\n\n### 이 부분 설명\n\n> 고른 "), note);
  assert.ok(!note.includes("[[부분]]"), note);
  assert.ok(note.includes(`### ${"가".repeat(120)}…\n\n${"가".repeat(130)}\n\n답 셋\n\n## 관련 글`), note);
  assert.equal(note.split("\n## 원문\n").length, 2);
  assert.ok(!again("", {}).includes("묻고 답한 것"));
});
test("묻고 답한 것: 다시 남기면 쌓이고, 남기지 않기로 해도 옛것은 남는다", () => {
  const one = { question: "하나?", quote: "", answer: "답 하나" };
  const two = { question: "둘?", quote: "", answer: "답 둘" };
  const first = again("", { asked: [one] });
  assert.equal(again(first, { asked: [one] }), first);
  assert.equal(again(first, {}), first);
  const both = again(first.replace("답 하나", "답 하나\n\n내가 덧붙임"), { asked: [one, two] });
  assert.ok(both.includes("### 하나?\n\n답 하나\n\n내가 덧붙임\n\n### 둘?\n\n답 둘\n\n## 원문"), both);
  const onlyAsked = again(first, { insight: "", asked: [two] }); // 정리 없이 묻기만 하고 남길 때
  assert.ok(onlyAsked.includes("## 한 줄\n새 요점.\n\n## 묻고 답한 것\n\n### 하나?\n\n답 하나\n\n### 둘?\n\n답 둘\n\n## 원문"), onlyAsked);
  assert.ok(again("", { insight: "", asked: [two] }).includes("---\n## 묻고 답한 것\n\n### 둘?"));
});
test("나중에 다시 볼 글: later 속성으로 적고, 표시하지 않고 다시 남기면 있던 값을 둔다", () => {
  const marked = again("", { later: true });
  assert.ok(marked.includes("tags:\n  - LLM\nlater: true\n---\n"), marked);
  assert.ok(!again("", {}).includes("later:"));
  assert.equal(again(marked, {}), marked);
  const done = marked.replace("later: true", "status: 읽음\nlater: false"); // Obsidian 에서 다 봤다고 껐다
  assert.equal(again(done, {}), done);
  assert.ok(again(done, { later: true }).includes("status: 읽음\nlater: true\n---"));
});
test("다시 남기기: 우리가 채우는 속성을 사용자가 고쳤으면 그대로 두고, 비워 뒀거나 없으면 채운다", () => {
  const source = "https://blog.example.com/focus";
  const first = again("", { source });
  assert.equal(again(first, { source }), first);
  const edited = first.replace(`source: "${source}"`, "source:\n  - https://a.example/1\n  - https://b.example/2\nstatus: 읽음");
  assert.equal(again(edited, { source }), first.replace(`source: "${source}"`, "source:\n  - https://a.example/1\n  - https://b.example/2").replace("  - LLM\n", "  - LLM\nstatus: 읽음\n"));
  assert.equal(again(first.replace(`source: "${source}"`, "source: "), { source }), first);
  assert.equal(again(again(""), { source }), first);
});
test("다시 남기기: 새 메모는 있던 메모 아래에 붙고, 고쳐 이어 쓴 메모는 바꾼다", () => {
  const first = again("", { memo: "옛 메모" });
  assert.ok(again(first, { memo: "딴 생각" }).includes("## 내 메모\n\n옛 메모\n\n딴 생각\n\n## 한 줄"));
  assert.ok(again(first, { memo: "옛 메모, 이어 씀" }).includes("## 내 메모\n\n옛 메모, 이어 씀\n\n## 한 줄"));
});
test("다시 남기기: 정리가 그대로면 그 안에 끼워 넣은 글도 남고, 정리가 바뀌면 새 정리로 바뀐다", () => {
  const edited = again("").replace("새 요점.", "새 요점.\n\n내가 끼운 줄");
  assert.ok(again(edited).includes("## 한 줄\n새 요점.\n\n내가 끼운 줄\n\n## 원문"));
  const changed = again(edited, { insight: "## 한 줄\n다른 요점." });
  assert.ok(changed.includes("## 한 줄\n다른 요점.\n\n## 원문"), changed);
});
test("다시 남기기: 원문이 바뀌면 새 원문 뒤에 덧붙인 글을 잇는다. 원문의 문장을 옮겨 적었어도 지킨다", () => {
  const added = "둘째 문단도 스무 글자가 넘게 적어 둔 글입니다.\n→ 이 말이 핵심";
  const edited = again("").trimEnd() + `\n\n${added}\n`;
  assert.ok(again(edited).endsWith(`둘째 문단도 스무 글자가 넘게 적어 둔 글입니다.\n\n${added}\n`));
  const text = "첫 문단은 고쳐 쓴 것이라 앞의 것과 다른 글입니다.\n\n둘째 문단도 스무 글자가 넘게 적어 둔 글입니다.\n\n새로 생긴 셋째 문단도 스무 글자가 넘습니다.";
  const changed = again(edited, { text });
  assert.ok(changed.endsWith(`## 원문\n\n${text}\n\n${added}\n`), changed);
});
test("다시 남기기: 직접 만든 절은 정리 뒤에, 맨 위에 쓴 글은 맨 위에 남는다. 코드 블록 안의 # 은 절이 아니다", () => {
  const edited = again("").replace("---\n## 한 줄", "---\n맨 위에 쓴 글\n\n# 내 정리\n\n```\n## 원문\n```\n\n## 한 줄");
  const note = again(edited, { insight: "## 한 줄\n다른 요점." });
  assert.ok(note.includes("---\n맨 위에 쓴 글\n\n## 한 줄\n다른 요점.\n\n# 내 정리\n\n```\n## 원문\n```\n\n## 원문\n\n첫 문단은"), note);
});
test("다시 남기기: 관련 글 절에 직접 적은 줄은 남기고 우리가 적은 링크는 새로 고른다", () => {
  const first = again("", { related: [{ file: "A.md", shared: ["LLM"] }] }).replace("- [[A]] (LLM)", "- [[A]] (LLM)\n- [[내가 이은 글]]");
  assert.ok(again(first, { related: [{ file: "B.md", shared: ["LLM"] }] }).includes("## 관련 글\n\n- [[B]] (LLM)\n- [[내가 이은 글]]\n\n## 원문"));
});
test("다시 남기기: 처음 형식의 키워드 줄은 태그로 옮기고, 옛 이름의 정리 절은 새 정리로 바꾼다", () => {
  const old = '---\nurl: "https://e.com/a"\nsaved: 2026-12-03\n---\n키워드: [[RAG]]\n\n## 한 줄\n옛.\n\n## 배울 점\n- 옛\n\n## 해 볼 것\n- 옛\n\n## 원문\n\n첫 문단은 스무 글자가 넘게 적어 둔 글입니다.\n';
  const note = again(old);
  assert.ok(note.startsWith('---\nurl: "https://e.com/a"\nsaved: 2026-12-03\ntags:\n  - RAG\n  - LLM\n---\n## 한 줄\n새 요점.\n\n## 원문\n'), note);
});

test("관련 글: 겹치는 태그가 많은 순, 같으면 드문 태그가 겹친 글, 같으면 최근 글", () => {
  const notes = [
    { name: "2026-11-01 A.md", url: "https://e.com/a", keywords: ["LLM", "RAG", "eval"] },
    { name: "2026-11-02 B.md", url: "https://e.com/b", keywords: ["LLM"] },
    { name: "2026-11-03 C.md", url: "https://e.com/c", keywords: ["Rust"] },
    { name: "2026-11-04 D.md", url: "https://e.com/d", keywords: ["llm"] },
    { name: "2026-11-05 E.md", url: "https://e.com/e", keywords: ["eval"] },
  ];
  assert.deepEqual(relatedNotes(notes, ["LLM", "eval"]), [
    { file: "2026-11-01 A.md", title: "A", date: "2026-11-01", url: "https://e.com/a", shared: ["LLM", "eval"] },
  ]);
  const two = [
    { name: "2026-11-01 A.md", url: "https://e.com/a", keywords: ["LLM", "RAG"] },
    { name: "2026-11-02 B.md", url: "https://e.com/b", keywords: ["LLM", "eval"] },
    { name: "2026-11-03 C.md", url: "https://e.com/c", keywords: ["LLM", "RAG"] },
    { name: "2026-11-04 D.md", url: "https://e.com/d", keywords: ["LLM", "RAG", "eval"] },
    { name: "2026-11-05 E.md", url: "https://e.com/e", keywords: ["RAG"] },
  ];
  const files = (list) => list.map((note) => note.file.slice(11, 12)).join("");
  assert.equal(files(relatedNotes(two, ["LLM", "RAG", "eval"])), "DBC"); // 셋이 겹친 D, 드문 eval 이 겹친 B, A 보다 최근인 C
  assert.equal(relatedNotes(two, ["LLM", "RAG", "eval"], { max: 1 }).length, 1);
});
test("관련 글: 태그가 하나만 겹치면 그 태그가 드물 때만 잇는다", () => {
  const note = (i, keywords) => ({ name: `2026-11-${String(i).padStart(2, "0")} N${i}.md`, url: `https://e.com/${i}`, keywords });
  const few = [note(1, ["AI-Safety"]), note(2, ["AI-Safety"]), note(3, ["WASM"])];
  assert.deepEqual(relatedNotes(few, ["AI-Safety"]), []); // 두 글에 붙은 태그 하나로는 잇지 않는다
  assert.deepEqual(relatedNotes(few, ["WASM", "AI-Safety"]).map((found) => found.title), ["N3"]);
  // 글이 많이 쌓이면 두 글에 붙은 태그도 드문 태그다
  const many = [...few, ...Array.from({ length: 57 }, (_, i) => note(i + 4, ["LLM"]))];
  assert.deepEqual(relatedNotes(many, ["AI-Safety", "LLM"]).map((found) => found.title), ["N2", "N1"]);
});
test("관련 글: 같은 주소의 노트, 링크로 쓸 수 없는 이름, 태그가 겹치지 않는 노트는 뺀다", () => {
  const notes = [
    { name: "2026-11-01 A.md", url: "https://e.com/a#top", keywords: ["LLM"] },
    { name: "x [y].md", url: "https://e.com/b", keywords: ["LLM"] },
    { name: "2026-11-03 C.md", url: "https://e.com/c", keywords: ["Rust"] },
    { name: "메모.md", url: "https://e.com/d", keywords: ["LLM", "RAG"] },
  ];
  assert.deepEqual(relatedNotes(notes, ["LLM", "RAG"], { url: "https://e.com/a" }), [{ file: "메모.md", title: "메모", date: "", url: "https://e.com/d", shared: ["LLM", "RAG"] }]);
  assert.deepEqual(relatedNotes(notes, []), []);
});

// ---------- 기억할 문장: 원문에 그대로 있는 인용만 남긴다 ----------

const { keepRealQuotes } = globalThis.__dualtrNotes;
const SOURCE = "Pipes are fine. The solution to a bad guy with an LLM is a good guy with an LLM.\nGet in losers, we’re building **AI**. 작업을 쪼개는 목적은 주의력을 관리하는 데 가까워 보임.";
const head = "## 한 줄\n요점.\n\n## 인사이트\n- **주장이다**: 까닭.\n\n## 기억할 문장\n";

test("인용: 원문에 그대로 있는 문장만 남기고, 번역은 그 아래 문단으로 붙인다", () => {
  const answer = `${head}> The solution to a bad guy with an LLM is a good guy with an LLM.\n> (나쁜 놈의 LLM은 좋은 놈의 LLM으로 막는다.)\n\n> Models will solve alignment by themselves.\n> (모델이 정렬 문제를 스스로 풀 것이다.)\n`;
  assert.equal(keepRealQuotes(answer, SOURCE), `${head}> The solution to a bad guy with an LLM is a good guy with an LLM.\n>\n> (나쁜 놈의 LLM은 좋은 놈의 LLM으로 막는다.)\n`);
});
test("인용: 따옴표, 문장 부호, 강조 표시, 빈칸이 달라도 낱말이 같으면 같은 문장이다", () => {
  const answer = `${head}> "Get in losers, we're building AI."\n> 작업을 쪼개는  목적은 주의력을 관리하는 데 가까워 보임\n`;
  assert.equal(keepRealQuotes(answer, SOURCE), `${head}> "Get in losers, we're building AI."\n\n> 작업을 쪼개는  목적은 주의력을 관리하는 데 가까워 보임\n`);
});
test("인용: 번역을 > 없이 다음 줄에 적었거나 같은 줄 끝에 적었어도 받는다", () => {
  const plain = `${head}> Get in losers, we’re building AI.\n(타라, 우리는 AI 를 만든다.)\n\n> Pipes are fine. (파이프는 멀쩡하다.)\n`;
  assert.equal(keepRealQuotes(plain, SOURCE), `${head}> Get in losers, we’re building AI.\n>\n> (타라, 우리는 AI 를 만든다.)\n\n> Pipes are fine.\n>\n> (파이프는 멀쩡하다.)\n`);
});
test("인용: 줄임표로 이은 인용은 조각이 모두, 그 순서로 원문에 있어야 한다", () => {
  assert.ok(keepRealQuotes(`${head}> Pipes are fine … a good guy with an LLM.\n`, SOURCE).includes("> Pipes are fine … a good guy with an LLM."));
  assert.ok(!keepRealQuotes(`${head}> a good guy with an LLM … Pipes are fine.\n`, SOURCE).includes(">"));
});
test("인용: 다 지어낸 것이면 그 절의 제목도 뺀다. 너무 짧은 인용은 가릴 수 없으니 뺀다", () => {
  const kept = "## 한 줄\n요점.\n\n## 인사이트\n- **주장이다**: 까닭.\n";
  assert.equal(keepRealQuotes(`${head}> Nothing like this was written.\n> (그런 말은 없었다.)\n`, SOURCE), kept);
  assert.equal(keepRealQuotes(`${head}> fine\n`, SOURCE), kept);
  // 번역을 > 없이 적는 모델: 인용을 빼면 그 번역 줄도 함께 빠져야 한다.
  assert.equal(keepRealQuotes(`${head}> Nothing like this was written.\n(그런 말은 없었다.)\n\n> Pipes are broken.\n(파이프가 고장났다.)\n`, SOURCE), kept);
});
test("인용: 인용이 없는 답, 코드 블록 안의 > 는 그대로 둔다", () => {
  const plain = "## 한 줄\n요점.\n\n## 인사이트\n- **주장이다**: 까닭.\n";
  assert.equal(keepRealQuotes(plain, SOURCE), plain);
  const code = `${head}\`\`\`\n> not a quote\n\`\`\`\n`;
  assert.equal(keepRealQuotes(code, SOURCE), code);
  assert.equal(keepRealQuotes("", SOURCE), "");
});
const SOURCE2 = "Revenue grew 3.5 percent last year, and the team is not able to explain why. We spend our complexity (and headcount) budget where it pays. 我们需要更多的注意力来审查代码。";
const FAKE = "> Models will solve alignment by themselves.";

test("인용: 인용과 번역 사이에 빈 줄이 있어도 번역으로 받고, 빼낸 인용의 번역은 남기지 않는다", () => {
  const spaced = `${head}> Pipes are fine.\n\n(파이프는 멀쩡하다.)\n\n${FAKE}\n\n(모델이 정렬 문제를 스스로 풀 것이다.)\n`;
  assert.equal(keepRealQuotes(spaced, SOURCE), `${head}> Pipes are fine.\n>\n> (파이프는 멀쩡하다.)\n`);
  // 빼낸 인용의 번역이 앞의 진짜 인용에 붙으면 안 된다.
  for (const tail of ["\n>\n(모델이 풀 것이다.)\n", "\n(모델이 풀 것이다.)\n(모델이 풀 것이다.)\n", "\n\n> (모델이 풀 것이다.)\n"]) {
    const once = keepRealQuotes(`${head}> Pipes are fine.\n${FAKE}${tail}`, SOURCE);
    assert.equal(once, `${head}> Pipes are fine.\n`, JSON.stringify(tail));
    assert.equal(keepRealQuotes(once, SOURCE), once);
  }
  // 다 지어낸 것이면 번역만 남아 절이 살아 있어서도 안 된다.
  assert.equal(keepRealQuotes(`${head}${FAKE}\n\n(모델이 풀 것이다.)\n`, SOURCE), "## 한 줄\n요점.\n\n## 인사이트\n- **주장이다**: 까닭.\n");
  // 번역이 없는 인용 뒤의 빈 줄과 본문은 그대로다.
  const plain = `${head}> Pipes are fine.\n\n\n끝말.\n`;
  assert.equal(keepRealQuotes(plain, SOURCE), plain);
});
test("인용: 같은 줄 끝에 붙인 번역 안에 괄호가 있어도, 인용 안에 괄호가 있어도 가른다", () => {
  assert.equal(keepRealQuotes(`${head}> Pipes are fine. (파이프(pipe)는 멀쩡하다(fine).)\n`, SOURCE), `${head}> Pipes are fine.\n>\n> (파이프(pipe)는 멀쩡하다(fine).)\n`);
  const inner = "We spend our complexity (and headcount) budget where it pays.";
  assert.equal(keepRealQuotes(`${head}> ${inner} (복잡성(과 인력) 예산을 쓴다.)\n`, SOURCE2), `${head}> ${inner}\n>\n> (복잡성(과 인력) 예산을 쓴다.)\n`);
  assert.equal(keepRealQuotes(`${head}> ${inner}\n`, SOURCE2), `${head}> ${inner}\n`);
});
test("인용: 숫자나 낱말의 경계를 바꾼 인용, 원문의 낱말을 줄임표로 이어 붙인 인용은 뺀다", () => {
  const kept = "## 한 줄\n요점.\n\n## 인사이트\n- **주장이다**: 까닭.\n";
  assert.equal(keepRealQuotes(`${head}> Revenue grew 35 percent last year.\n`, SOURCE2), kept); // 원문은 3.5
  assert.equal(keepRealQuotes(`${head}> The team is notable.\n`, SOURCE2), kept); // 원문은 not able
  assert.equal(keepRealQuotes(`${head}> Pipes are … bad … with an LLM.\n`, SOURCE), kept);
  const real = `${head}> Revenue grew 3.5 percent last year, and the team is not able to explain why.\n`;
  assert.equal(keepRealQuotes(real, SOURCE2), real);
  // 낱말 끝에 붙은 각주 번호 ("operate2.")는 원문의 낱말이 아니다: 그 앞에서 끝난 인용도 받는다.
  const noted = `${head}> The cost dominates the systems we operate.\n`;
  assert.equal(keepRealQuotes(noted, "The cost dominates the systems we operate2.\n\nRather than that, we wait."), noted);
  // 띄어 쓰지 않는 글자는 낱말 경계를 따지지 않는다.
  const han = `${head}> 我们需要更多的注意力\n`;
  assert.equal(keepRealQuotes(han, SOURCE2), han);
});
test("인용: 원문에 있는 괄호 문장은 번역이 아니라 인용이다 (다시 걸러도 그대로)", () => {
  const source = `${SOURCE} (Attention is the scarce resource here.)`;
  for (const middle of ["> Made up sentence here.\n", "\n", ""]) {
    const once = keepRealQuotes(`${head}> Pipes are fine.\n${middle}> (Attention is the scarce resource here.)\n`, source);
    assert.equal(once, `${head}> Pipes are fine.\n\n> (Attention is the scarce resource here.)\n`, JSON.stringify(middle));
    assert.equal(keepRealQuotes(once, source), once);
  }
});
test("인용: 줄 끝이 CRLF 인 답도 가린다", () => {
  const answer = `${head}> Pipes are fine.\n> Made up sentence here.\n(지어낸 문장.)\n`.split("\n").join("\r\n");
  assert.equal(keepRealQuotes(answer, SOURCE), `${head}> Pipes are fine.\n`);
});
test("인용: 한 번 거른 답을 다시 걸러도 그대로다", () => {
  const answer = `${head}> Get in losers, we’re building AI.\n(타라.)\n> Pipes are fine.\n> Made up sentence here.\n\n끝말.\n`;
  const once = keepRealQuotes(answer, SOURCE);
  assert.equal(once, `${head}> Get in losers, we’re building AI.\n>\n> (타라.)\n\n> Pipes are fine.\n\n끝말.\n`);
  assert.equal(keepRealQuotes(once, SOURCE), once);
});
test("인용: 거른 답을 노트에 넣어도 인용 모양이 남는다", async () => {
  const insight = keepRealQuotes(`${head}> Get in losers, we’re building AI.\n> (타라.)\n`, SOURCE);
  const note = buildNote({ ...BASIC, insight });
  assert.ok(note.includes("## 기억할 문장\n> Get in losers, we’re building AI.\n>\n> (타라.)\n\n## 원문\n"), note);
});

test("같은 글을 가리는 열쇠: 글 안의 자리(#제목)는 떼고, 주소로 쓰이는 #/ 와 #! 는 남긴다", () => {
  const { noteKey } = globalThis.__dualtrNotes;
  assert.equal(noteKey("https://e.com/a#intro"), "https://e.com/a");
  assert.equal(noteKey("https://e.com/a"), "https://e.com/a");
  assert.equal(noteKey("https://e.com/#/post/1"), "https://e.com/#/post/1");
  assert.equal(noteKey("https://e.com/#!/post/1"), "https://e.com/#!/post/1");
});
test("같은 글을 가리는 열쇠: 어디서 눌렀는지 적은 꼬리표는 떼고, 글을 가리키는 값은 남긴다", () => {
  const { noteKey } = globalThis.__dualtrNotes;
  assert.equal(noteKey("https://e.com/topic?id=39021&utm_source=x&utm_medium=rss&utm_campaign=news&ref=hackertab.dev"), "https://e.com/topic?id=39021");
  assert.equal(noteKey("https://e.com/a?utm_source=x#intro"), "https://e.com/a");
  assert.equal(noteKey("https://e.com/a?fbclid=1&gclid=2&mc_cid=3&UTM_Source=4"), "https://e.com/a");
  assert.equal(noteKey("https://e.com/?utm_source=x#/post/1"), "https://e.com/#/post/1");
  // 글을 가리키는 값, 버전이나 가지 이름인 ref, 이름이 비슷할 뿐인 값은 그대로 둔다. 남은 값은 고쳐 쓰지 않는다
  for (const url of ["https://e.com/topic?id=1", "https://e.com/doc?ref=v1.2", "https://e.com/doc?ref=main", "https://e.com/a?utmost=1&q=a%20b+c", "https://e.com/a?"]) assert.equal(noteKey(url), url);
});
