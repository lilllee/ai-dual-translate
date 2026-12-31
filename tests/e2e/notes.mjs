// 인사이트 뽑기와 Obsidian 에 남기기를 실제 브라우저에서 검사한다.
// 모델은 이 파일 안의 가짜 OpenAI 호환 서버가 맡는다. 실제 서버(config.local.json)는 쓰지 않는다.
// 폴더 고르는 창은 자동으로 누를 수 없어서, 브라우저가 주는 가상 폴더(OPFS)의 하위 디렉터리를 진짜 폴더 대신 쓴다.
// 가상 폴더는 권한 없음과 Obsidian 이 켜진 폴더의 쓰기 실패를 재현하지 못한다. 그것은 단위 테스트(tests/vault.test.js)와 손으로 하는 확인이 맡는다.
//   npm run test:e2e:notes
//   BROWSER="C:\...\chrome.exe" HEADED=1 npm run test:e2e:notes
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep, waitFor } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || detail === "" ? "" : `  →  ${detail}`}`);
  if (!ok) failures.push(name);
}

// ---------- 가짜 모델 서버 + 검사용 페이지 ----------

const PAGES = ["article.html", "article-div.html", "article-thread.html", "article-comments.html"];
const readRequests = []; // 읽기 패널이 보낸 요청 (요약 · 분석 · 인사이트)
const noteQuestions = []; // 전에 읽은 글에 묻는 요청
const corrections = []; // 답에 섞인 다른 나라 말을 고쳐 달라는 요청
const keywordRequests = []; // 남길 때 키워드를 묻는 요청
let nextKeywords = "LLM, AI safety"; // 키워드 요청에 돌려줄 답
const compareRequests = []; // 인사이트를 전에 읽은 글과 비교해 달라는 요청
let nextLinks = "none"; // 그 답

// 인사이트의 답. 노트에 들어가면 안 되는 것들을 일부러 섞었다: 태그, 그림, 위키링크, 나쁜 링크, 그려지는 코드 블록, 플러그인 명령.
// 끝의 인용 둘 가운데 첫째만 첫 글(article.html)에 있는 문장이다. 둘째는 지어낸 것이고, 둘째 글에는 둘 다 없다.
const INSIGHT = [
  '## 한 줄\n\n가짜 인사이트의 **요점**이다.\n\n## 인사이트\n\n- 기법: 첫째 <img src=x onerror="window.__xss=1"> ![추적](https://example.com/p.png)\n',
  "- 조심할 것: [[가짜 링크]] 와 [나쁜 링크](javascript:window.__xss=1)\n\n```mermaid\ngraph TD; A[<%* tp.x %>]\n",
  "```\n\n- 해 볼 것: `= this.file.name` 을 돌려 본다\n\n## 기억할 문장\n\n",
  '> "That short life surprises people who are used to background pages."\n(짧은 수명은 백그라운드 페이지에 익숙한 사람을 놀라게 한다.)\n\n> Workers never sleep at all.\n> (워커는 잠들지 않는다.)\n',
];

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ object: "list", data: [{ id: "fake-gpt" }] }));
  }
  if (path === "/v1/chat/completions") {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      const system = body.messages[0].content;
      const send = (content) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });

      if (system.startsWith("You choose index keywords")) {
        keywordRequests.push(body);
        await sleep(300); // 두 번 눌렀을 때 첫 요청이 아직 끝나지 않았게
        send(nextKeywords);
      } else if (system.startsWith("You answer questions from")) {
        noteQuestions.push(body.messages);
        send("워커의 수명 이야기는 전에 읽었다 [2]. 없는 번호 [7].");
      } else if (system.startsWith("You help a reader connect")) {
        compareRequests.push(body.messages[1].content);
        await sleep(1200); // 비교가 끝나기 전에 남기기를 눌렀을 때를 본다
        send(nextLinks);
      } else if (system.startsWith("You repair a text")) {
        corrections.push(body.messages[1].content);
        send("1. 아주");
      } else if (system.startsWith("You help a reader") && body.messages.at(-1).content.endsWith("섞인 말로 답해 줘")) {
        send("답은 очень 쉽다.");
      } else if (system.startsWith("You help a reader")) {
        const first = body.messages[1].content;
        readRequests.push({ body, first });
        const insight = first.includes("Pull out the insights in this text");
        for (const chunk of insight ? INSIGHT : ["## 한 줄 요약\n\n가짜 요약."]) {
          if (res.destroyed) return;
          send(chunk);
          await sleep(250);
        }
      } else {
        // 번역 요청
        const paragraphs = body.messages.at(-1).content.split("\n\n%%\n\n").length;
        send(Array.from({ length: paragraphs }, (_, i) => `가짜 번역 ${i + 1}`).join("\n\n%%\n\n"));
      }
      res.end("data: [DONE]\n\n");
    });
    return;
  }
  const name = PAGES.find((page) => path === `/${page}`);
  if (!name) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(join(HERE, name)));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

let browser;
let exitCode = 1;
let current = null; // 중단됐을 때 상태를 볼 페이지
try {
  // 화면 언어를 한국어로 맞춘다: 문구와 하위 폴더의 처음 이름("읽은 글")이 여기에 달려 있다.
  browser = await launch({ lang: "ko" });
  const { cdp, worker, openPage, command, contextMenu, tabIdOf, popupUrl, extensionUrl } = browser;
  console.log(`브라우저: ${browser.product}`);

  const servers = [{ id: "fake", name: "가짜 서버", baseUrl: origin + "/v1", apiKey: "test-key", body: {}, models: ["fake-gpt"] }];
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify({ servers, selected: { serverId: "fake", model: "fake-gpt" } })} })`);

  // 패널 안(shadow root)을 들여다보는 도우미
  const ROOT = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
  const reader = (page) => {
    const q = (expr) => page.eval(`(() => { const root = ${ROOT}; if (!root) return null; return ${expr}; })()`);
    const ask = async (scope, question) => {
      await q(`(root.querySelector('[data-mode=ask]').click(), root.querySelector('[data-scope=${scope}]').click(), true)`);
      await q(`((box) => { box.value = ${JSON.stringify(question)}; box.dispatchEvent(new Event("input", { bubbles: true })); return true; })(root.querySelector(".ask textarea"))`);
      await q("(root.querySelector('.ask button').click(), true)");
    };
    return {
      q,
      isOpen: () => page.eval(`!!${ROOT}`),
      selected: () => q("root.querySelector('[role=tab][aria-selected=true]')?.dataset.mode"),
      headings: () => q("[...root.querySelectorAll('.answer h3')].map((h) => h.textContent)"),
      click: (selector) => q(`(root.querySelector(${JSON.stringify(selector)}).click(), true)`),
      text: (selector) => q(`root.querySelector(${JSON.stringify(selector)})?.innerText ?? null`),
      // 묻기 탭에서 묻는다: 전에 읽은 글에 | 이 글에
      askNotes: (question) => ask("notes", question),
      askPage: (question) => ask("ask", question),
      // 메모 칸에 글을 넣는다 (사람이 친 것처럼 input 이벤트까지).
      memo: (text) => q(`((box) => { box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event("input", { bubbles: true })); return true; })(root.querySelector(".memo"))`),
      done: () =>
        waitFor(
          "답 완성",
          async () => {
            const states = (await q("[...root.querySelectorAll('.answer')].map((a) => a.dataset.state)")) || [];
            return states.length >= 1 && states.every((state) => state !== "streaming");
          },
          30000,
        ),
    };
  };
  const step = async (title, page) => {
    console.log(`\n${title}`);
    if (page) {
      current = page;
      await page.front();
    }
  };
  // 인사이트를 열고 답이 다 올 때까지 기다린다.
  const openInsight = async (page, url) => {
    await page.front();
    await command("insight-page", url);
    const r = reader(page);
    await waitFor("패널 열림", () => r.isOpen(), 10000);
    await r.done();
    return r;
  };

  // ===== [1] 인사이트를 여는 길 =====
  const urlA = origin + "/article.html";
  const a = await openPage(urlA);
  await step("[1] 인사이트 열기", a);
  const popup = await openPage(popupUrl(await tabIdOf(urlA)));
  check("팝업에 전에 읽은 글에 묻는 단추가 있다", (await popup.eval("document.querySelector('#notes')?.textContent ?? null")) === "전에 읽은 글에 묻기");
  check("팝업에 인사이트 단추가 있다", (await popup.eval("document.querySelector('#insight')?.textContent ?? null")) === "이 글의 인사이트");
  await popup.close();

  const ra = await openInsight(a, urlA);
  check("인사이트 탭이 열리고 답이 그려진다", (await ra.selected()) === "insight" && JSON.stringify(await ra.headings()) === JSON.stringify(["한 줄", "인사이트", "기억할 문장"]), `${await ra.selected()} ${JSON.stringify(await ra.headings())}`);
  const quotesA = await ra.q("[...root.querySelectorAll('.answer blockquote')].map((quote) => [...quote.querySelectorAll('p')].map((p) => p.textContent.trim()))");
  check("원문에 있는 인용만 남고, 번역은 그 아래에 붙는다", JSON.stringify(quotesA) === JSON.stringify([['"That short life surprises people who are used to background pages."', "(짧은 수명은 백그라운드 페이지에 익숙한 사람을 놀라게 한다.)"]]), JSON.stringify(quotesA));
  const sent = readRequests.at(-1)?.first ?? "";
  check("인사이트 요청에 그 과제가 들어 있다", sent.includes("## 인사이트") && sent.includes("<article>"), sent.slice(-300));

  await ra.click(".close");
  await waitFor("패널 닫힘", async () => !(await ra.isOpen()), 5000);
  await contextMenu("dualtr-insight", urlA);
  await waitFor("패널 다시 열림", () => ra.isOpen(), 10000).catch(() => {});
  check("우클릭 메뉴로도 열린다", (await ra.isOpen()) && (await ra.selected()) === "insight", String(await ra.selected()));

  await ra.click("[data-mode=summary]");
  await waitFor("요약", async () => ((await ra.headings()) || []).includes("한 줄 요약"), 15000).catch(() => {});
  check("요약 탭은 그대로다", JSON.stringify(await ra.headings()) === JSON.stringify(["한 줄 요약"]), JSON.stringify(await ra.headings()));

  // ===== [2] 단추 줄 =====
  const urlB = origin + "/article-div.html";
  const b = await openPage(urlB);
  await step("[2] 답 아래의 단추 줄", b);
  await command("insight-page", urlB);
  const rb = reader(b);
  await waitFor("패널 열림", () => rb.isOpen(), 10000);
  await waitFor("쓰는 중", async () => ((await rb.q("[...root.querySelectorAll('.answer')].map((a) => a.dataset.state)")) || []).includes("streaming"), 10000).catch(() => {});
  const early = await rb.q("!!root.querySelector('.savebar')");
  await rb.done();
  await waitFor("단추 줄", () => rb.q("!!root.querySelector('.savebar')"), 5000).catch(() => {});
  check("답이 다 오기 전에는 단추 줄이 없고, 다 오면 생긴다", early === false && (await rb.q("!!root.querySelector('.savebar')")) === true, `쓰는 중: ${early}`);
  await rb.click("[data-mode=summary]");
  await waitFor("요약", async () => ((await rb.headings()) || []).includes("한 줄 요약"), 15000).catch(() => {});
  await waitFor("요약의 단추 줄", () => rb.q("!!root.querySelector('.savebar')"), 5000).catch(() => {});
  check("요약 탭에도 단추 줄이 있다", (await rb.q("!!root.querySelector('.savebar')")) === true);
  await rb.click("[data-mode=insight]");
  check("인사이트 탭으로 돌아오면 다시 있다", (await rb.q("!!root.querySelector('.savebar')")) === true);

  // ===== [3] 폴더를 고르지 않았을 때 =====
  await step("[3] 폴더를 고르지 않았을 때", b);
  const saveState = (r) => r.text(".savestate");
  const waitState = (r, prefix) => waitFor(`상태: ${prefix}`, async () => ((await saveState(r)) ?? "").startsWith(prefix), 15000).catch(() => {});
  await rb.click(".save");
  await waitState(rb, "저장할 폴더");
  check("안내와 '설정 열기'가 보인다", (await saveState(rb)) === "저장할 폴더를 아직 고르지 않았습니다." && (await rb.text(".saveaction")) === "설정 열기", `${await saveState(rb)} / ${await rb.text(".saveaction")}`);
  await rb.click(".saveaction");
  const optionsUrl = extensionUrl("options/options.html");
  await waitFor("설정 화면", () => browser.strays.some((url) => url.startsWith(optionsUrl)), 10000).catch(() => {});
  check("'설정 열기'를 누르면 설정 화면이 열린다", browser.strays.some((url) => url.startsWith(optionsUrl)), JSON.stringify(browser.strays));

  await rb.askNotes("전에 뭘 읽었지?");
  await waitFor("안내", async () => (await rb.q("!!root.querySelector('.opensettings')")) === true, 10000).catch(() => {});
  check("폴더가 없으면 전에 읽은 글에 물어도 그렇게 알리고 설정으로 이어 준다", (await rb.text(".error p")) === "저장할 폴더를 아직 고르지 않았습니다." && (await rb.text(".opensettings")) === "설정 열기" && noteQuestions.length === 0, String(await rb.text(".thread")));
  await rb.click(".again");
  await rb.click("[data-mode=insight]");

  // ===== [4] 남기기 =====
  // 확장의 페이지 안에서: 가상 폴더(OPFS)의 하위 디렉터리를 진짜 폴더 대신 넣고, 거기 쓰인 노트를 읽는다.
  const ext = await openPage(optionsUrl);
  const inExt = (body) => ext.eval(`(async () => { const vault = await import(chrome.runtime.getURL("lib/vault.js")); const opfs = await navigator.storage.getDirectory(); ${body} })()`);
  const vault = {
    install: () => inExt(`await opfs.removeEntry("vault", { recursive: true }).catch(() => {}); await vault.setVaultHandle(await opfs.getDirectoryHandle("vault", { create: true })); return true;`),
    connect: () => inExt(`await vault.setVaultHandle(await opfs.getDirectoryHandle("vault", { create: true })); return true;`),
    forget: () => inExt(`await vault.clearVaultHandle(); return true;`),
    list: (folder) =>
      inExt(`const names = []; try { const dir = await (await opfs.getDirectoryHandle("vault")).getDirectoryHandle(${JSON.stringify(folder)}); for await (const name of dir.keys()) names.push(name); } catch {} return names.sort();`),
    read: (folder, name) =>
      inExt(`try { const dir = await (await opfs.getDirectoryHandle("vault")).getDirectoryHandle(${JSON.stringify(folder)}); return await (await (await dir.getFileHandle(${JSON.stringify(name)})).getFile()).text(); } catch (err) { return "ERR " + err.name; }`),
    write: (folder, name, text) =>
      inExt(`const dir = await (await opfs.getDirectoryHandle("vault")).getDirectoryHandle(${JSON.stringify(folder)}); await vault.writeFile(dir, ${JSON.stringify(name)}, ${JSON.stringify(text)}); return true;`),
  };
  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const FOLDER = "읽은 글";
  await vault.install();

  await step("[4] 남기기", a);
  await ra.click("[data-mode=insight]");
  const fileA = `${today} How service workers stay alive.md`;
  await ra.click(".save");
  await waitState(ra, "남겼습니다");
  check("남기면 파일 이름과 키워드를 보여 준다", (await saveState(ra)) === `남겼습니다: ${fileA}\n키워드: LLM, AI-safety`, await saveState(ra));
  const noteA = await vault.read(FOLDER, fileA);
  check("노트는 머리말(제목, 주소, 날짜, 태그), 정리, 원문 순서다", noteA.startsWith(`---\ntitle: "How service workers stay alive"\nurl: "${urlA}"\nsaved: ${today}\ntags:\n  - LLM\n  - AI-safety\n---\n## 한 줄\n`) && noteA.includes("\n## 원문\n\n"), noteA.slice(0, 200));
  check("노트에도 원문에 있는 인용만 들어간다", noteA.includes('\n## 기억할 문장\n\n> "That short life surprises people who are used to background pages."\n>\n> (짧은 수명은 백그라운드 페이지에 익숙한 사람을 놀라게 한다.)\n>\n> [원문에서 보기](' + urlA + '#:~:text=That%20short%20life%20surprises,used%20to%20background%20pages)\n\n## 한 줄 요약\n\n가짜 요약.\n\n## 원문\n') && !noteA.includes("Workers never sleep"), noteA.slice(noteA.indexOf("## 기억할 문장"), noteA.indexOf("## 원문") + 8));
  const original = noteA.split("\n## 원문\n\n")[1] ?? "";
  check("원문 절에 글의 본문이 있다", original.includes("BODYMARK1") && original.includes("state has to live in storage"), original.slice(0, 200));
  const kept = ["\\<img", "\\![추적]", "\\[\\[가짜 링크]]", "[나쁜 링크\\](javascript:", "`​= this.file.name`"].filter((piece) => !noteA.includes(piece));
  const leaked = ["나쁜 링크](javascript:", "```mermaid", "<%", "<img"].filter((piece) => noteA.replaceAll("\\<img", "").includes(piece));
  check("노트 안의 위험한 글은 다듬어져 있다", kept.length === 0 && leaked.length === 0, `빠진 것 ${JSON.stringify(kept)}, 남은 것 ${JSON.stringify(leaked)}`);
  const asked = keywordRequests[0]?.messages[1].content ?? "";
  check("키워드 요청은 제목과 정리만 보낸다 (원문은 보내지 않는다)", keywordRequests.length === 1 && asked.startsWith("<existing>\n(none)\n</existing>") && asked.includes("Title: How service workers stay alive") && asked.includes("가짜 인사이트") && !asked.includes("BODYMARK1"), asked.slice(0, 200));
  check("키워드 요청은 고른 모델로 보낸다", keywordRequests[0]?.model === "fake-gpt", JSON.stringify(keywordRequests[0]?.model));

  // ===== [5] 둘째 글 =====
  await step("[5] 둘째 글: 쌓인 키워드를 다시 쓴다", b);
  nextKeywords = "llm, RAG";
  const before = keywordRequests.length;
  check("인용이 모두 원문에 없으면 그 절이 통째로 빠진다", JSON.stringify(await rb.headings()) === JSON.stringify(["한 줄", "인사이트"]) && (await rb.q("root.querySelectorAll('.answer blockquote').length")) === 0, JSON.stringify(await rb.headings()));
  check("단추 줄 위에 메모 칸이 있다", (await rb.q("root.querySelector('.savebar .memo')?.placeholder")) === "내 생각 한 줄 (노트에 함께 남습니다)", String(await rb.q("root.querySelector('.savebar .memo')?.placeholder")));
  await rb.memo("나중에 써먹자 ![x](https://example.com/p.png)");
  await rb.click(".save");
  await rb.click(".save"); // 두 번 눌러도
  await waitState(rb, "남겼습니다");
  await sleep(600);
  check("두 번 눌러도 요청은 하나다", keywordRequests.length === before + 1, String(keywordRequests.length - before));
  const askedB = keywordRequests.at(-1)?.messages[1].content ?? "";
  check("둘째 글의 키워드 요청에 첫 글의 키워드가 들어 있다", askedB.startsWith("<existing>\nLLM, AI-safety\n</existing>"), askedB.slice(0, 80));
  const filesAfterB = await vault.list(FOLDER);
  const fileB = filesAfterB.find((name) => name !== fileA);
  const noteB = fileB ? await vault.read(FOLDER, fileB) : "";
  check("페이지가 알려 주는 글쓴이와 발행일이 노트에 있다", noteB.startsWith(`---\ntitle: "Notes on batching requests"\nurl: "${urlB}"\nauthor: "Dana Park"\npublished: 2026-11-30\nsaved: ${today}\n`), noteB.slice(0, 200));
  check("이미 있는 키워드는 그 표기로 적힌다", filesAfterB.length === 2 && noteB.includes("\ntags:\n  - LLM\n  - RAG\n---\n"), `${JSON.stringify(filesAfterB)} ${noteB.slice(0, 120)}`);
  check("메모는 노트 맨 앞에 다듬어져 들어간다", noteB.includes("---\n## 내 메모\n\n나중에 써먹자 \\![x]") && noteB.includes("\n\n## 한 줄\n") && !noteB.includes(" ![x]("), noteB.slice(0, 220));
  check("남긴 뒤에도 메모 칸의 글은 그대로다", (await rb.q("root.querySelector('.memo').value")) === "나중에 써먹자 ![x](https://example.com/p.png)");
  const stemA = fileA.replace(/\.md$/, "");
  check("노트에 전에 읽은 관련 글이 링크로 적힌다", noteB.includes(`\n\n## 관련 글\n\n- [[${stemA}]] (LLM)\n\n## 원문\n`), noteB.slice(noteB.indexOf("## 관련 글") - 20, noteB.indexOf("## 관련 글") + 120));
  const shown = await rb.q("(() => { const box = root.querySelector('.savebar .related'); return box ? { text: box.innerText, links: [...box.querySelectorAll('a')].map((a) => [a.textContent, a.href, a.target, a.rel]) } : null; })()");
  check("패널에 관련 글이 보이고, 누르면 그 글의 원문이 새 탭에 열린다", !!shown && shown.text.startsWith("전에 읽은 관련 글") && shown.text.includes(today) && shown.text.includes("LLM") && JSON.stringify(shown.links) === JSON.stringify([["How service workers stay alive", urlA, "_blank", "noopener noreferrer"]]), JSON.stringify(shown));
  check("첫 글을 남겼을 때는 관련 글이 없었다", !noteA.includes("## 관련 글") && (await ra.q("!!root.querySelector('.related')")) === false);

  // ===== [6] 같은 글을 다시 남기기 =====
  await step("[6] 같은 글을 다시 남기기", a);
  const beforeAgain = keywordRequests.length;
  await ra.click(".save");
  await waitState(ra, "이미 남긴 글");
  check("같은 글을 다시 남기면 묻는다 (모델은 부르지 않는다)", (await saveState(ra)) .startsWith(`이미 남긴 글입니다: ${fileA}. 덮어쓸까요? 내 메모와 덧붙인 글은 남고`) && (await ra.text(".saveaction")) === "덮어쓰기" && keywordRequests.length === beforeAgain, `${await saveState(ra)} / ${await ra.text(".saveaction")}`);
  check("묻는 동안 노트는 그대로다", (await vault.read(FOLDER, fileA)) === noteA);
  // 그 사이에 Obsidian 에서 고쳤다: 며칠 전에 남긴 글이고, 절과 속성과 끝의 글을 직접 덧붙였다.
  const edited = noteA.replace(`saved: ${today}`, "saved: 2026-01-02\nstatus: 읽음").replace("\n## 원문\n", "\n## 내 생각\n\n[[다른 노트]]와 이어진다\n\n## 원문\n") + "\n끝에 덧붙인 글\n";
  await vault.write(FOLDER, fileA, edited);
  await ra.memo("다시 읽고 적은 메모");
  nextKeywords = "I cannot help with that request because it is unclear to me.";
  await ra.click(".saveaction");
  await waitState(ra, "남겼습니다");
  check("키워드를 못 받아도 남기고, 그렇게 알린다", (await saveState(ra)) === `남겼습니다: ${fileA}\n키워드는 뽑지 못했습니다.`, await saveState(ra));
  const noteA2 = await vault.read(FOLDER, fileA);
  check("덮어쓰기를 누르면 그 파일에 다시 쓴다 (새 파일을 만들지 않는다)", (await vault.list(FOLDER)).length === 2 && noteA2.includes("\n## 한 줄\n"), noteA2.slice(0, 120));
  check("덮어써도 처음 날짜, 태그, 직접 더한 속성이 남고 새 메모가 들어간다", noteA2.startsWith(`---\ntitle: "How service workers stay alive"\nurl: "${urlA}"\nsaved: 2026-01-02\ntags:\n  - LLM\n  - AI-safety\nstatus: 읽음\n---\n## 내 메모\n\n다시 읽고 적은 메모\n\n## 한 줄\n`), noteA2.slice(0, 220));
  check("덮어써도 직접 만든 절과 끝에 덧붙인 글이 남는다 (원문은 한 번만)", noteA2.includes("\n## 내 생각\n\n[[다른 노트]]와 이어진다\n\n") && noteA2.endsWith("\n\n끝에 덧붙인 글\n") && noteA2.split("BODYMARK1").length === 2, noteA2.slice(-300));
  await ra.memo("");

  // ===== [6-2] 전에 읽은 글에 묻기 =====
  await step("[6-2] 전에 읽은 글에 묻기", a);
  const readsBefore = readRequests.length;
  await ra.askNotes("워커는 왜 잠들지?");
  await waitFor("답", async () => (await ra.q("!!root.querySelector('.related')")) === true, 10000).catch(() => {});
  const question = noteQuestions[0]?.[1]?.content ?? "";
  check("최근 노트부터 번호를 붙여 보낸다 (메모와 정리만, 원문은 빼고)", question.includes(`<note number="1">\nTitle: Notes on batching requests\nSaved: ${today}\n`) && question.includes('<note number="2">\nTitle: How service workers stay alive\nSaved: 2026-01-02\n') && question.includes("다시 읽고 적은 메모") && question.includes("[[다른 노트]]와 이어진다") && !question.includes("BODYMARK1") && question.endsWith("워커는 왜 잠들지?"), question.slice(0, 400));
  const cited = await ra.q("[...root.querySelectorAll('.related li')].map((li) => [li.querySelector('a')?.textContent, li.querySelector('a')?.href])");
  check("답이 든 글이 링크로 붙는다 (없는 번호는 빼고)", JSON.stringify(cited) === JSON.stringify([["How service workers stay alive", urlA]]) && (await ra.text(".related")).includes("노트 2개를 읽었습니다."), JSON.stringify(cited));
  check("지금 보는 글은 보내지 않는다", readRequests.length === readsBefore && noteQuestions.length === 1);
  await ra.click("[data-mode=insight]");
  await ra.click("[data-mode=ask]");
  check("묻기 탭으로 돌아오면 고른 쪽과 대화가 그대로다", (await ra.q("root.querySelector('[data-scope=notes]').getAttribute('aria-pressed')")) === "true" && (await ra.q("root.querySelectorAll('.question').length")) === 1);
  await ra.click("[data-scope=ask]");
  check("'이 글' 쪽은 따로 비어 있다", (await ra.q("root.querySelectorAll('.question').length")) === 0);
  await ra.click("[data-mode=insight]");

  const revisit = await openPage(urlA + "?utm_source=letter");
  await step("     남긴 글을 다시 열 때", revisit);
  const rv = await openInsight(revisit, urlA + "?utm_source=letter");
  await waitFor("남긴 날", () => rv.q("!root.querySelector('.savedbefore').hidden"), 5000).catch(() => {});
  check("남긴 날을 알려 준다 (주소의 꼬리표가 달라도)", (await rv.text(".savedbefore")) === "2026-01-02에 남긴 글입니다.", String(await rv.text(".savedbefore")));
  await revisit.close();

  // 소개 글: 원래 글의 주소가 노트에 남는다
  const urlT = origin + "/article-thread.html";
  const board = await openPage(urlT);
  await step("     소개 글 남기기", board);
  const rt = await openInsight(board, urlT);
  nextKeywords = "IDE";
  check("남긴 적이 없는 글에는 아무 말도 없다", (await rt.q("root.querySelector('.savedbefore').hidden")) === true);
  await rt.click("[data-mode=summary]");
  await rt.done();
  await waitFor("요약의 단추 줄", () => rt.q("!!root.querySelector('.savebar')"), 5000).catch(() => {});
  await rt.click(".save");
  await waitState(rt, "남겼습니다");
  const fileT = (await vault.list(FOLDER)).find((name) => name.includes("편집기"));
  const noteT = fileT ? await vault.read(FOLDER, fileT) : "";
  check("소개 글의 노트에 원래 글의 주소가 있다 (꼬리표는 뗀다)", noteT.startsWith(`---\ntitle: "기존 편집기는 사라지고 있다"\nurl: "${urlT}"\nsource: "https://editor.example.com/blog/focus"\nsaved: ${today}\n`) && !noteT.includes("REPLYMARK"), noteT.slice(0, 200));
  check("요약 탭에서 남기면 받아 둔 인사이트와 요약이 함께 들어간다", noteT.includes("---\n## 한 줄\n") && noteT.includes("\n\n## 한 줄 요약\n\n가짜 요약.\n\n") && noteT.split("## 원문").length === 2, noteT.slice(0, 700));
  check("묻고 답한 것이 없으면 그것을 남길지 묻는 칸도 없다", (await rt.q("!!root.querySelector('.keepasked')")) === false);
  await rt.askPage("왜 사라지지?");
  await rt.done();
  await waitFor("묻기 탭의 단추 줄", () => rt.q("!!root.querySelector('.savebar')"), 5000).catch(() => {});
  check("묻기 탭에서도 남길 수 있고, 묻고 답한 것을 남기는 쪽이 켜져 있다", (await rt.q("root.querySelector('.keepasked')?.checked ?? null")) === true && (await rt.text(".askedchoice")) === "묻고 답한 것도 남기기 (1개)" && (await rt.q("!!root.querySelector('.share')")) === false, String(await rt.text(".savebar")));
  await rt.click("[data-mode=insight]");
  check("정리 탭에서는 꺼져 있다", (await rt.q("root.querySelector('.keepasked')?.checked ?? null")) === false);
  await rt.click("[data-mode=ask]");
  await rt.click(".later");
  await rt.click(".save");
  await waitFor("덮어쓸지 묻기", () => rt.q("!!root.querySelector('.saveaction')"), 10000).catch(() => {});
  await rt.click(".saveaction");
  await waitState(rt, "남겼습니다");
  const noteT2 = fileT ? await vault.read(FOLDER, fileT) : "";
  check("나중에 다시 볼 글로 표시하면 속성으로 적힌다", !noteT.includes("later:") && noteT2.includes("  - IDE\nlater: true\n---\n"), noteT2.slice(0, 300));
  check("묻고 답한 것이 정리 뒤, 원문 앞에 들어간다", noteT2.includes("\n\n## 묻고 답한 것\n\n### 왜 사라지지?\n\n#### 한 줄 요약\n\n가짜 요약.\n\n") && noteT2.indexOf("## 묻고 답한 것") > noteT2.indexOf("\n## 한 줄 요약") && noteT2.indexOf("## 묻고 답한 것") < noteT2.indexOf("\n## 원문") && noteT2.split("\n## 한 줄\n").length === 2, noteT2.slice(0, 900));
  await rt.askPage("섞인 말로 답해 줘");
  await waitFor("고친 답", async () => /쉽다/.test((await rt.text(".thread")) ?? "") && (await rt.q("[...root.querySelectorAll('.answer')].at(-1).dataset.state")) === "done", 10000).catch(() => {});
  const repaired = (await rt.q("[...root.querySelectorAll('.answer')].at(-1).innerText")) ?? "";
  check("답에 섞인 다른 나라 말은 그 조각만 고쳐 받아 바꾼다", repaired.includes("답은 아주 쉽다.") && corrections.length === 1 && corrections[0] === "1. 답은 очень 쉽다.\nBroken: очень", `${repaired} / ${JSON.stringify(corrections)}`);
  await inExt(`await (await (await opfs.getDirectoryHandle("vault")).getDirectoryHandle(${JSON.stringify(FOLDER)})).removeEntry(${JSON.stringify(fileT ?? "")}).catch(() => {}); return true;`);
  await board.close();

  // ===== [6-3] 전에 읽은 글과 비교 =====
  // 비교한 것은 닫힌 Shadow DOM 안에 있어 페이지의 스크립트로는 볼 수 없다: 개발자 도구의 눈(pierce)으로 읽는다.
  const comparedIn = async (page) => {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true }, page.session);
    const find = (node, test) => (test(node) ? node : [...(node.shadowRoots ?? []), ...(node.children ?? [])].map((child) => find(child, test)).find(Boolean));
    const attr = (node, name) => node.attributes?.[node.attributes.indexOf(name) + 1];
    const box = find(root, (node) => node.attributes?.includes("class") && attr(node, "class") === "compared");
    if (!box) return null;
    const textOf = (node) => (node.localName === "style" ? "" : (node.nodeValue ?? "") + (node.children ?? []).map(textOf).join(""));
    const links = [];
    find(box, (node) => (node.localName === "a" && links.push(attr(node, "href")), false));
    return { closed: box.shadowRoots[0].shadowRootType === "closed", text: box.shadowRoots.map(textOf).join(""), links };
  };
  const urlC = origin + "/article-comments.html";
  const c = await openPage(urlC);
  await step("[6-3] 전에 읽은 글과 비교", c);
  nextKeywords = "LLM, RAG";
  nextLinks = "2 | Notes on batching requests | differs | 언제 묶나 | 그 글은 묶어 보내라 하고, <b>이 글</b>은 하나씩 보내라 한다.\n1 | 지어낸 글 | same | 물음 | 없는 글이다.";
  const askedBefore = keywordRequests.length;
  const rc = await openInsight(c, urlC);
  await rc.click(".save"); // 비교하는 중에 누른다
  await waitState(rc, "남겼습니다");
  const seen = await comparedIn(c);
  check("인사이트 아래에 이어지는 글과 까닭이 보인다 (번호가 틀려도 제목을 따르고, 지어낸 글은 뺀다)", seen?.text === "전에 읽은 글과 비교Notes on batching requests" + today + "다른 점: 그 글은 묶어 보내라 하고, <b>이 글</b>은 하나씩 보내라 한다." && JSON.stringify(seen.links) === JSON.stringify([urlB]), JSON.stringify(seen));
  check("페이지의 스크립트는 그 글을 읽지 못한다", seen?.closed && (await rc.q("root.querySelector('.compared').shadowRoot")) === null && (await rc.q("root.innerHTML.includes('Notes on batching')")) === false, JSON.stringify(seen));
  const comparing = compareRequests[0] ?? "";
  check("비교에는 노트의 한 줄과 인사이트만 보낸다 (메모와 원문은 빼고)", compareRequests.length === 1 && comparing.startsWith("<new>\nTitle: Reviewing code nobody wrote\n\n## 한 줄\n") && comparing.includes('<article number="1">\nTitle: Notes on batching requests\n\n## 한 줄\n') && comparing.includes('<article number="2">\nTitle: How service workers stay alive\n\n## 한 줄\n') && !comparing.includes("나중에 써먹자") && !comparing.includes("다시 읽고 적은 메모") && !comparing.includes("[[다른 노트]]") && !comparing.includes("BODYMARK1"), comparing.slice(0, 900));
  check("비교하는 중에 남겨도 키워드는 한 번만 묻는다", keywordRequests.length === askedBefore + 1, String(keywordRequests.length - askedBefore));
  const fileC = (await vault.list(FOLDER)).find((name) => name.includes("Reviewing code"));
  const noteC = fileC ? await vault.read(FOLDER, fileC) : "";
  check("노트의 관련 글 아래에 어떻게 이어지는지 적힌다", noteC.includes("\n## 관련 글\n\n- [[" + fileB.replace(/\.md$/, "") + "]] (LLM, RAG)\n  - **다른 점**: 그 글은 묶어 보내라 하고, \\<b>이 글\\</b>은 하나씩 보내라 한다.\n\n## 원문\n"), noteC.slice(noteC.indexOf("## 관련 글") - 20, noteC.indexOf("## 관련 글") + 260));
  check("위에 보인 글을 남긴 뒤에 또 적지 않는다", (await rc.q("!!root.querySelector('.savebar .related')")) === false);
  await rc.click("[data-mode=summary]");
  check("요약 탭에는 비교가 없다", (await comparedIn(c)) === null);
  await c.close();
  const again = await openPage(urlC);
  await cdp.evaluate(worker, "chrome.storage.session.get(null).then((all) => chrome.storage.session.remove(Object.keys(all).filter((key) => all[key] === " + JSON.stringify(nextLinks) + ")))");
  const slow = await openInsight(again, urlC); // 비교만 새로 묻는다: 1초 남짓 걸린다
  await slow.q("(getSelection().removeAllRanges(), window.__line = root.querySelector('.answer li'), true)");
  await waitFor("늦게 온 비교", async () => !!(await comparedIn(again)), 5000).catch(() => {});
  check("비교가 늦게 와도 읽던 답을 다시 그리지 않는다", !!(await comparedIn(again)) && compareRequests.length === 2 && (await slow.q("window.__line === root.querySelector('.answer li') && [...root.querySelector('.thread').children].map((node) => node.className).join()")) === "answer,compared,savebar", String(await slow.q("[...root.querySelector('.thread').children].map((node) => node.className).join()")));
  await slow.click(".close");
  await again.eval("location.reload()").catch(() => {});
  await sleep(1500);
  await openInsight(again, urlC);
  await waitFor("다시 연 글의 비교", async () => !!(await comparedIn(again)), 5000).catch(() => {});
  check("같은 글을 다시 열면 모델에 묻지 않고 비교를 보여 준다", !!(await comparedIn(again)) && compareRequests.length === 2 && keywordRequests.length === askedBefore + 1, `${compareRequests.length} ${keywordRequests.length - askedBefore}`);
  await again.close();
  await cdp.evaluate(worker, "chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, compareNotes: false } }))");
  const off = await openPage(urlC);
  await openInsight(off, urlC);
  await sleep(1000);
  check("설정에서 끄면 비교하지 않는다", (await comparedIn(off)) === null);
  await off.close();
  await cdp.evaluate(worker, "chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, compareNotes: true } }))");
  await inExt(`await (await (await opfs.getDirectoryHandle("vault")).getDirectoryHandle(${JSON.stringify(FOLDER)})).removeEntry(${JSON.stringify(fileC ?? "")}).catch(() => {}); return true;`);

  await step("     인용에서 원문의 자리로", a);
  await a.eval("(getSelection().removeAllRanges(), scrollTo(0, 0), document.querySelector('article').style.paddingTop = '3000px', true)");
  check("원문에 있는 인용에만 '원문에서 보기'가 있다", (await ra.q("[...root.querySelectorAll('.jump')].map((node) => node.textContent).join()")) === "원문에서 보기");
  await ra.click(".jump");
  await waitFor("고른 글", () => a.eval("String(getSelection()) !== ''"), 5000).catch(() => {});
  const jumped = await a.eval("(() => { const { top, bottom } = getSelection().getRangeAt(0).getBoundingClientRect(); return { text: String(getSelection()).replace(/\\s+/g, ' '), seen: scrollY > 1000 && top >= 0 && bottom <= innerHeight }; })()").catch((err) => ({ err: err.message }));
  check("누르면 그 문장이 골라지고 화면에 보인다", jumped.text === "That short life surprises people who are used to background pages" && jumped.seen, JSON.stringify(jumped));
  await a.eval("(document.querySelector('article').style.paddingTop = '', document.querySelector('article').hidden = true)");
  await ra.click(".jump");
  await waitFor("못 찾음", async () => (await ra.text(".jump")) !== "원문에서 보기", 5000).catch(() => {});
  check("글이 사라졌으면 찾지 못했다고 알린다", (await ra.text(".jump")) === "페이지에서 찾지 못했습니다", await ra.text(".jump"));
  await a.eval("(document.querySelector('article').hidden = false, true)");

  // ===== [7] 공유용 복사 =====
  await step("[7] 공유용 복사", a);
  await cdp.send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"], origin }).catch(() => {});
  await ra.click(".share");
  await waitFor("복사 알림", async () => (await ra.text(".share")) === "복사했습니다", 5000).catch(() => {});
  check("복사하면 알려 준다", (await ra.text(".share")) === "복사했습니다", await ra.text(".share"));
  // 윈도우의 클립보드는 줄바꿈을 CRLF 로 돌려준다.
  const clip = (await a.eval("navigator.clipboard.readText().catch((e) => 'ERR ' + e.message)")).replaceAll("\r\n", "\n");
  check("제목, 한 줄, 주소 세 줄을 넣는다", clip === `How service workers stay alive\n가짜 인사이트의 요점이다.\n${urlA}`, JSON.stringify(clip));
  await ra.memo("팀에 돌려 볼 글\n둘째 줄");
  await ra.click(".share");
  await sleep(300);
  const clipMemo = (await a.eval("navigator.clipboard.readText().catch((e) => 'ERR ' + e.message)")).replaceAll("\r\n", "\n");
  check("메모가 있으면 제목 다음 줄에 넣는다", clipMemo === `How service workers stay alive\n팀에 돌려 볼 글 둘째 줄\n가짜 인사이트의 요점이다.\n${urlA}`, JSON.stringify(clipMemo));
  check("그러는 동안 페이지에서 스크립트가 실행되지 않았다", (await a.eval("typeof window.__xss")) === "undefined" && (await b.eval("typeof window.__xss")) === "undefined");

  // ===== [8] 설정 화면의 폴더 절 =====
  // (폴더 고르는 창과 권한 물음은 자동으로 누를 수 없다. 그것은 손으로 확인한다.)
  await vault.forget();
  const opt = await openPage(optionsUrl);
  await step("[8] 설정 화면의 폴더 절", opt);
  const field = (selector, what = "textContent") => opt.eval(`document.querySelector(${JSON.stringify(selector)})?.${what} ?? null`);
  const waitField = (selector, value) => waitFor(`${selector} = ${value}`, async () => (await field(selector)) === value, 8000).catch(() => {});
  await waitField("#vault-name", "폴더를 고르지 않았습니다.");
  check(
    "폴더가 없으면 그렇게 보이고, 권한 허용·연결 끊기 단추는 없다",
    (await field("#vault-name")) === "폴더를 고르지 않았습니다." && (await field("#vault-grant", "hidden")) === true && (await field("#vault-forget", "hidden")) === true && (await field("#vault-permission")) === "",
    `${await field("#vault-name")} / ${await field("#vault-permission")}`,
  );
  check("하위 폴더 칸에 지금 이름이 들어 있다", (await field("#notes-folder", "value")) === FOLDER, await field("#notes-folder", "value"));

  // 다른 탭에서 폴더가 정해진 뒤 이 화면으로 돌아오면 새로 읽는다.
  await ext.front();
  await vault.connect();
  await opt.front();
  await waitField("#vault-name", "vault");
  check(
    "폴더가 있으면 이름과 '허용됨'이 보인다 (화면이 다시 보일 때 새로 읽는다)",
    (await field("#vault-name")) === "vault" && (await field("#vault-permission")) === "허용됨" && (await field("#vault-grant", "hidden")) === true && (await field("#vault-forget", "hidden")) === false,
    `${await field("#vault-name")} / ${await field("#vault-permission")}`,
  );

  await opt.eval("document.querySelector('#vault-forget').click()");
  await waitField("#vault-name", "폴더를 고르지 않았습니다.");
  check("연결 끊기는 폴더만 잊는다 (노트는 그대로다)", (await field("#vault-name")) === "폴더를 고르지 않았습니다." && (await vault.list(FOLDER)).length === 2, JSON.stringify(await vault.list(FOLDER)));

  await opt.eval("(() => { const input = document.querySelector('#notes-folder'); input.value = '  내/글 '; input.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#save').click(); })()");
  await waitField("#saved", "저장했습니다.");
  const stored = await cdp.evaluate(worker, "chrome.storage.local.get('settings').then((r) => r.settings.notesFolder)");
  check("하위 폴더 이름은 저장 단추로 저장되고 정리된다", (await field("#notes-folder", "value")) === "내글" && stored === "내글", `${await field("#notes-folder", "value")} / ${stored}`);

  const wasOn = await field("#compare-notes", "checked");
  await opt.eval("(document.querySelector('#compare-notes').click(), document.querySelector('#save').click())");
  const isOff = async () => (await cdp.evaluate(worker, "chrome.storage.local.get('settings').then((r) => r.settings.compareNotes)")) === false;
  await waitFor("비교 끔", isOff, 5000).catch(() => {});
  check("전에 읽은 글과 비교는 켜져 있고, 꺼서 저장할 수 있다", wasOn === true && (await isOff()) && (await field("#compare-notes", "checked")) === false, String(wasOn));

  await vault.connect();
  await step("[9] 바꾼 하위 폴더에 남기기", b);
  nextKeywords = "LLM";
  await rb.click(".save");
  await waitFor("새 폴더에 남김", async () => (await vault.list("내글")).length === 1, 15000).catch(() => {});
  check("바꾼 하위 폴더에 남는다 (앞의 폴더는 그대로다)", (await vault.list("내글")).length === 1 && (await vault.list(FOLDER)).length === 2, `${JSON.stringify(await vault.list("내글"))} / ${await saveState(rb)}`);

  // ===== [10] 확장이 새로고침된 뒤 (맨 끝에 둔다: 이 뒤로는 확장의 백그라운드에 말을 걸 수 없다) =====
  // 열려 있던 탭의 패널은 옛 확장의 것이다. [남기기]를 누르면 "남기는 중…"에서 멈추지 않고, 페이지를 새로고침하라고 알려야 한다.
  await step("[10] 확장이 새로고침된 뒤", b);
  await cdp.evaluate(worker, "chrome.runtime.reload()").catch(() => {});
  await sleep(1500);
  await rb.click(".save");
  await waitFor("새로고침 안내", async () => ((await saveState(rb)) ?? "").includes("새로고침"), 6000).catch(() => {});
  check(
    "확장이 새로고침된 뒤 남기기를 누르면 멈추지 않고, 페이지를 새로고침하라고 알린다",
    (await saveState(rb)) === "남기지 못했습니다. 확장 프로그램이 새로고침됐습니다. 이 페이지를 새로고침해 주세요." &&
      (await rb.q("root.querySelector('.save').disabled")) === false &&
      (await rb.q("root.querySelector('.saveaction')")) === null,
    `${await saveState(rb)} / 단추 꺼짐: ${await rb.q("root.querySelector('.save').disabled")}`,
  );

  console.log(failures.length ? `\n실패 ${failures.length}건:\n - ${failures.join("\n - ")}` : "\n모든 항목 통과");
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.error(`\n중단: ${err.stack || err.message}`);
  if (current) {
    const state = await current
      .eval(`JSON.stringify({ url: location.href, panel: !!document.querySelector('.dualtr-panel-host'), thread: document.querySelector('.dualtr-panel-host')?.shadowRoot?.querySelector('.thread')?.innerText?.slice(0, 300) ?? null })`)
      .catch((e) => e.message);
    console.error(`상태: ${state} / 읽기 요청 ${readRequests.length}건, 키워드 요청 ${keywordRequests.length}건`);
  }
} finally {
  await browser?.close();
  server.close();
  process.exit(exitCode);
}
