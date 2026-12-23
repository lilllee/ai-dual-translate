// 읽기 패널(지금 보는 글 요약 · 분석)을 실제 브라우저에서 검사한다.
// 모델은 이 파일 안의 가짜 OpenAI 호환 서버가 맡는다 (무엇을 보냈는지 확인하려고).
// 마지막 단계만 config.local.json 의 실제 서버를 쓴다. 그 파일이 없으면 그 단계는 건너뛴다.
//   npm run test:e2e:reader
//   BROWSER="C:\...\chrome.exe" HEADED=1 npm run test:e2e:reader
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep, waitFor } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCAL_CONFIG = join(HERE, "../../config.local.json");
const REAL = existsSync(LOCAL_CONFIG) ? JSON.parse(readFileSync(LOCAL_CONFIG, "utf8")).servers[0] : null;

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || detail === "" ? "" : `  →  ${detail}`}`);
  if (!ok) failures.push(name);
}

// ---------- 가짜 모델 서버 + 검사용 페이지 ----------

const PAGES = ["article.html", "article-div.html", "article-frame.html", "article-old.html", "article-comments.html", "article-thread.html", "empty.html"];
const readRequests = []; // 읽기 패널이 보낸 요청
const translateRequests = [];
let modelsDelayMs = 0; // 모델 목록을 늦게 보내 볼 때만 올린다 (팝업이 목록을 받기 전의 모습을 보려고)

// 일부러 Markdown 한가운데서 끊어 보낸다 (쓰는 도중의 화면도 깨지지 않아야 한다).
const answerChunks = (mode, model, n) => [
  "## 한 줄 ",
  `요약\n\n가짜 ${mode === "analysis" ? "분석" : "요약"} ${n}번째 답 (${model}).\n\n## 핵`,
  "심\n\n- **서비스 ",
  "워커**는 `이벤트`에 깨어난다\n",
  '- 둘째 항목 <img src=x onerror="window.__xss=1"> <script>window.__xss=1</script>\n',
  "  - 안쪽 항목\n\n",
  "[문서](https://example.com/doc) 와 [나쁜 링크](javascript:window.__xss=1) ![추적 그림](https://example.com/pixel.png)\n\n```\nconst a = 1;\n```\n\n",
  "| 항목 | 값 |\n|:---|---:|\n| 대기 ",
  "시간 | 30초 |\n| ~~옛 값~~ | **\"새 값\"**이다 |\n\n- [x] 끝낸 일\n",
];

const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/v1/models") {
    return setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "fake-gpt" }, { id: "fake-mini" }] }));
    }, modelsDelayMs);
  }
  if (path === "/v1/chat/completions") {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      const send = (content) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });

      if (!body.messages[0].content.startsWith("You help a reader")) {
        // 번역 요청
        translateRequests.push(body);
        const paragraphs = body.messages.at(-1).content.split("\n\n%%\n\n").length;
        send(Array.from({ length: paragraphs }, (_, i) => `가짜 번역 ${i + 1}`).join("\n\n%%\n\n"));
        return res.end("data: [DONE]\n\n");
      }

      const first = body.messages[1].content;
      const last = body.messages.at(-1).content;
      const entry = {
        body,
        first,
        mode: /Analyze the article/.test(first) ? "analysis" : "summary",
        authorization: req.headers.authorization,
        closedEarly: false,
      };
      readRequests.push(entry);
      res.on("close", () => (entry.closedEarly = !res.writableEnded));

      let chunks;
      let delay = 120;
      if (first.includes("LONG0 ")) {
        // 화면보다 훨씬 긴 답
        chunks = Array.from({ length: 30 }, (_, i) => `긴 답의 ${i + 1}번째 문단입니다. 패널 높이를 넘기려고 같은 말을 여러 번 되풀이합니다. 같은 말을 여러 번 되풀이합니다.\n\n`);
        delay = 30;
      } else if (body.messages.length === 2) {
        chunks = answerChunks(entry.mode, body.model, readRequests.filter((r) => r.mode === entry.mode && r.body.messages.length === 2).length);
      } else if (last.includes("천천히")) {
        chunks = Array.from({ length: 40 }, (_, i) => `조각${i + 1} `);
        delay = 250;
      } else {
        chunks = ["이어 묻기에 ", `대한 답: ${last}`];
      }
      for (const chunk of chunks) {
        if (res.destroyed) return;
        send(chunk);
        await sleep(delay);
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

// 아무도 듣지 않는 주소: 잠깐 열었다 닫은 포트
const deadOrigin = await new Promise((ok) => {
  const temp = createServer().listen(0, "127.0.0.1", () => {
    const { port } = temp.address();
    temp.close(() => ok(`http://127.0.0.1:${port}`));
  });
});

let browser;
let exitCode = 1;
let current = null; // 중단됐을 때 상태를 볼 페이지
try {
  browser = await launch({ initialUrl: origin + "/article.html?early", keepPage: (at) => at.includes("opened=") });
  const { cdp, worker, openPage, pageAt, initialPage, clickAction, command, contextMenu, tabIdOf, popupUrl, badge } = browser;
  console.log(`브라우저: ${browser.product}`);

  const servers = [
    { id: "fake", name: "가짜 프록시", baseUrl: origin + "/v1", apiKey: "test-key", body: {}, models: ["fake-gpt", "fake-mini"] },
    { id: "dead", name: "꺼진 서버", baseUrl: deadOrigin + "/v1", apiKey: "", body: {}, models: ["ghost-model"] },
    ...(REAL ? [REAL] : []),
  ];
  const selectModel = (serverId, model) =>
    cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify({ servers, selected: { serverId, model } })} })`);
  await selectModel("fake", "fake-gpt");
  // 확장은 글의 첫 답을 브라우저가 켜져 있는 동안 기억한다 (lib/cache.js). 그 기억을 지운다.
  const forget = () => cdp.evaluate(worker, "chrome.storage.session.clear()");

  // 패널 안(shadow root)을 들여다보는 도우미
  const ROOT = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
  const reader = (page) => {
    const q = (expr) => page.eval(`(() => { const root = ${ROOT}; if (!root) return null; return ${expr}; })()`);
    return {
      q,
      isOpen: () => page.eval(`!!${ROOT}`),
      selected: () => q("root.querySelector('[role=tab][aria-selected=true]')?.dataset.mode"),
      states: () => q("[...root.querySelectorAll('.answer')].map((a) => a.dataset.state)"),
      text: () => q("root.querySelector('.thread').innerText"),
      againLabel: () => q("root.querySelector('.again').textContent"),
      click: (selector) => q(`(root.querySelector(${JSON.stringify(selector)}).click(), true)`),
      done: (count = 1) =>
        waitFor(
          "답 완성",
          async () => {
            const states = (await q("[...root.querySelectorAll('.answer')].map((a) => a.dataset.state)")) || [];
            return states.length >= count && states.every((state) => state !== "streaming");
          },
          30000,
        ),
    };
  };
  const key = async (page, key, code, vk, text) => {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }, page.session);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk }, page.session);
  };
  const step = async (title, page) => {
    console.log(`\n${title}`);
    if (page) {
      current = page;
      await page.front();
    }
  };

  // ===== [1] 단축키로 열기 =====
  const url = origin + "/article.html?main";
  const p = await openPage(url);
  const r = reader(p);
  await step("[1] 단축키(Alt+S)로 요약 열기", p);
  check("열기 전에는 패널이 없다", !(await r.isOpen()));
  await command("summarize-page", url);
  await waitFor("패널 열림", () => r.isOpen(), 10000);
  check("패널이 열리고 '요약'이 골라져 있다", (await r.selected()) === "summary", await r.selected());
  const streamingSeen = await waitFor("쓰는 중", async () => ((await r.states()) || []).includes("streaming"), 10000).catch(() => false);
  check("답을 받는 동안 '쓰는 중' 상태다", !!streamingSeen);
  const partial = await r.q("root.querySelector('.answer').innerText.length");
  check("답이 오는 대로 화면에 쓴다 (끝나기 전에 글이 보인다)", (await r.states())?.[0] !== "streaming" || partial > 0, String(partial));
  check("받는 동안 단추는 '중지'다", (await r.states())?.[0] !== "streaming" || (await r.againLabel()) === "중지", await r.againLabel());
  await r.done();
  check("다 받으면 '다시 만들기'로 돌아온다", (await r.againLabel()) === "다시 만들기", await r.againLabel());
  check("쓰는 모델 이름이 보인다", (await r.q("root.querySelector('.model').textContent")) === "fake-gpt");
  check("글 제목이 보인다", (await r.q("root.querySelector('.title').textContent")) === "How service workers stay alive");
  check("읽은 본문 길이가 보인다", /^본문 [\d,]+자$/.test(await r.q("root.querySelector('.meta').textContent")), await r.q("root.querySelector('.meta').textContent"));
  const box = await r.q("(() => { const b = root.querySelector('.panel').getBoundingClientRect(); return { right: Math.round(innerWidth - b.right), top: Math.round(b.top), height: Math.round(b.height), width: Math.round(b.width), vh: innerHeight }; })()");
  check("패널은 화면 오른쪽에 위에서 아래까지 붙는다", box.right === 0 && box.top === 0 && box.height === box.vh && box.width === 420, JSON.stringify(box));

  // ===== [2] 무엇을 보냈나 =====
  const bodyShown = () => r.q("(() => { const box = root.querySelector('.body'); return { open: box.open, text: root.querySelector('.bodytext').textContent }; })()");
  const shut = await bodyShown();
  await r.click(".body summary");
  await waitFor("본문 펼침", async () => (await bodyShown()).text !== "", 5000).catch(() => {});
  const spread = await bodyShown();
  check("누르면 읽은 본문이 그대로 펼쳐진다", !shut.open && shut.text === "" && spread.open && spread.text.includes("BODYMARK1") && readRequests[0].first.includes(spread.text), `${shut.open} ${JSON.stringify(spread).slice(0, 200)}`);
  await r.click(".body summary");

  await step("[2] 모델에게 보낸 글", p);
  const sent = readRequests[0];
  check("요청은 한 번만 나갔다", readRequests.length === 1, String(readRequests.length));
  check("고른 모델과 그 서버의 키로 보낸다", sent.body.model === "fake-gpt" && sent.authorization === "Bearer test-key", `${sent.body.model} ${sent.authorization}`);
  check("스트리밍으로 요청한다", sent.body.stream === true);
  check("제목을 보낸다", sent.first.includes("Title: How service workers stay alive"));
  const included = ["BODYMARK1", "BODYMARK2", "BODYMARK3", "LISTMARK", "CODEMARK", "QUOTEMARK", "state has to live in storage"];
  check("본문 문단·목록·코드·인용을 모두 보낸다", included.every((mark) => sent.first.includes(mark)), included.filter((mark) => !sent.first.includes(mark)).join(","));
  const excluded = ["NAVMARK", "SIDEMARK", "COMMENTMARK", "FOOTMARK", "HIDDENMARK"];
  check("메뉴·사이드바·댓글·바닥글·숨은 글은 보내지 않는다", excluded.every((mark) => !sent.first.includes(mark)), excluded.filter((mark) => sent.first.includes(mark)).join(","));
  check("소제목과 목록에 표시를 붙인다", sent.first.includes("## What keeps a worker running") && sent.first.includes("- LISTMARK"));
  check("요약을 시킨다", sent.mode === "summary" && /Summarize/.test(sent.first));
  check("한국어로 답하라고 한다", /Korean/.test(sent.body.messages[0].content));

  // ===== [3] 답 그리기 =====
  await step("[3] 답을 화면에 그리기", p);
  const drawn = await r.q(`({
    headings: [...root.querySelectorAll('.answer h3')].map((h) => h.textContent),
    strong: root.querySelector('.answer li strong')?.textContent ?? null,
    inlineCode: root.querySelector('.answer li code')?.textContent ?? null,
    nested: root.querySelector('.answer li li')?.textContent.trim() ?? null,
    pre: root.querySelector('.answer pre')?.textContent.trim() ?? null,
    links: [...root.querySelectorAll('.answer a')].map((a) => a.getAttribute('href') + '|' + a.target + '|' + a.rel),
    injected: root.querySelectorAll('.answer img, .answer script, .answer [onerror], .answer [src]').length,
    text: root.querySelector('.answer').textContent,
    headers: [...root.querySelectorAll('.answer table th')].map((th) => th.textContent + ':' + th.style.textAlign),
    cells: [...root.querySelectorAll('.answer table td')].map((td) => td.textContent),
    cellMarks: [root.querySelector('.answer td del')?.textContent, root.querySelector('.answer td strong')?.textContent],
    task: (() => { const box = root.querySelector('.answer li input'); return box ? box.type + ':' + box.checked + ':' + box.disabled : null; })(),
    attributes: [...root.querySelectorAll('.answer *')].flatMap((e) => e.getAttributeNames()).filter((n, i, all) => all.indexOf(n) === i).sort(),
  })`);
  const answerStyle = await r.q("(() => { const a = root.querySelector('.answer'); return a.lang + '|' + getComputedStyle(a).wordBreak; })()");
  check("한국어 답은 낱말 가운데서 줄이 꺾이지 않는다", answerStyle === "ko|keep-all", answerStyle);
  check("제목이 제목으로 그려진다", JSON.stringify(drawn.headings) === JSON.stringify(["한 줄 요약", "핵심"]), JSON.stringify(drawn.headings));
  check("굵은 글씨·코드·안쪽 목록·코드 블록이 그려진다", drawn.strong === "서비스 워커" && drawn.inlineCode === "이벤트" && drawn.nested === "안쪽 항목" && drawn.pre === "const a = 1;", JSON.stringify(drawn));
  check("링크는 새 탭으로 열리고, http 가 아닌 주소는 링크가 되지 않는다", drawn.links.length === 1 && drawn.links[0] === "https://example.com/doc|_blank|noopener noreferrer", JSON.stringify(drawn.links));
  check("답에 든 태그는 옮기지 않는다 (실행되지 않고, 앞뒤 글은 남는다)", drawn.injected === 0 && drawn.text.includes("둘째 항목") && (await p.eval("window.__xss === undefined")), JSON.stringify(drawn));
  check("그림은 불러오지 않고 설명 글만 보여 준다", drawn.injected === 0 && drawn.text.includes("추적 그림"), drawn.text);
  check(
    "표가 표로 그려진다 (정렬, 칸 안의 강조 포함)",
    JSON.stringify(drawn.headers) === JSON.stringify(["항목:left", "값:right"]) &&
      JSON.stringify(drawn.cells) === JSON.stringify(["대기 시간", "30초", "옛 값", '"새 값"이다']) &&
      JSON.stringify(drawn.cellMarks) === JSON.stringify(["옛 값", '"새 값"']),
    JSON.stringify([drawn.headers, drawn.cells, drawn.cellMarks]),
  );
  check("체크 목록은 누를 수 없는 체크 상자로 그려진다", drawn.task === "checkbox:true:true", String(drawn.task));
  check(
    "모델의 답에서 온 속성은 정해 둔 것만 남는다",
    drawn.attributes.every((name) => ["href", "target", "rel", "style", "type", "disabled", "checked", "class", "start"].includes(name)),
    JSON.stringify(drawn.attributes),
  );

  // ===== [4] 분석 =====
  await step("[4] 분석 탭", p);
  await r.click("[data-mode=analysis]");
  await waitFor("분석 요청", () => readRequests.length === 2, 10000).catch(() => {});
  await r.done();
  check("분석을 누르면 분석을 시킨다", readRequests[1]?.mode === "analysis" && /Analyze/.test(readRequests[1].first), readRequests[1]?.mode);
  check("같은 글을 보낸다", readRequests[1]?.first.includes("BODYMARK1"));
  check("분석 답이 보인다", /가짜 분석 1번째 답/.test(await r.text()), await r.text());
  await r.click("[data-mode=summary]");
  await sleep(600);
  check("요약으로 돌아가면 받아 둔 답을 보여 준다 (다시 묻지 않는다)", /가짜 요약 1번째 답/.test(await r.text()) && readRequests.length === 2, `${readRequests.length}`);

  // ===== [5] 이어 묻기 =====
  await step("[5] 이어 묻기 (키보드로)", p);
  await p.eval("window.__pageKeys.length = 0");
  check("묻기 전에는 '묻기' 단추가 꺼져 있다", await r.q("root.querySelector('.ask button').disabled"));
  await r.q("(root.querySelector('.ask textarea').focus(), true)");
  await key(p, "j", "KeyJ", 74, "j");
  await cdp.send("Input.insertText", { text: " 는 무슨 뜻인가요?" }, p.session);
  check("입력한 글이 질문 칸에 들어간다", (await r.q("root.querySelector('.ask textarea').value")) === "j 는 무슨 뜻인가요?", await r.q("root.querySelector('.ask textarea').value"));
  await key(p, "Enter", "Enter", 13, "\r");
  await waitFor("이어 묻기 요청", () => readRequests.length === 3, 10000).catch(() => {});
  await r.done(2);
  const follow = readRequests[2];
  check("Enter 로 질문을 보낸다", !!follow);
  check(
    "앞선 답과 질문을 함께 보낸다",
    JSON.stringify(follow?.body.messages.map((m) => m.role)) === JSON.stringify(["system", "user", "assistant", "user"]) &&
      follow.body.messages[2].content.includes("가짜 요약 1번째 답") &&
      follow.body.messages[3].content === "j 는 무슨 뜻인가요?",
    JSON.stringify(follow?.body.messages.slice(2)),
  );
  check("글도 다시 보낸다", follow?.first.includes("BODYMARK1"));
  check("질문과 답이 차례로 보인다", (await r.q("root.querySelector('.question')?.textContent")) === "j 는 무슨 뜻인가요?" && /이어 묻기에 대한 답: j 는 무슨 뜻인가요\?/.test(await r.text()), await r.text());
  check("질문 칸이 비워진다", (await r.q("root.querySelector('.ask textarea').value")) === "");
  const askBox = await r.q("(() => { const t = root.querySelector('.ask textarea'); return { scroll: t.scrollHeight, client: t.clientHeight }; })()");
  check("비운 질문 칸에 스크롤이 생기지 않는다", askBox.scroll <= askBox.client, JSON.stringify(askBox));
  check("패널에서 누른 키가 페이지의 단축키로 새지 않는다", (await p.eval("window.__pageKeys.length")) === 0, await p.eval("JSON.stringify(window.__pageKeys)"));

  // ===== [6] 중지 · 다시 만들기 · 복사 =====
  await step("[6] 중지, 다시 만들기, 복사", p);
  await r.q("(() => { const t = root.querySelector('.ask textarea'); t.value = '천천히 답해 주세요'; t.dispatchEvent(new Event('input', { bubbles: true })); root.querySelector('.ask button').click(); return true; })()");
  await waitFor("천천히 오는 답", async () => /조각2/.test((await r.text()) || ""), 15000).catch(() => {});
  check("답을 받는 중에는 이어 물을 수 없다", await r.q("root.querySelector('.ask button').disabled"));
  await r.click(".again"); // 지금은 '중지'
  await sleep(1500);
  const stopped = readRequests[3];
  const afterStop = await r.text();
  check("중지를 누르면 받던 데서 멈춘다", (await r.states())?.every((state) => state === "done") && /조각2/.test(afterStop) && !/조각40/.test(afterStop), JSON.stringify(await r.states()));
  check("서버로 가던 요청도 끊는다", stopped?.closedEarly === true, String(stopped?.closedEarly));
  await sleep(800);
  check("멈춘 뒤에는 글이 더 늘지 않는다", (await r.text()) === afterStop);

  await cdp.send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"], origin }).catch(() => {});
  await p.front();
  await r.click(".copy");
  await waitFor("복사 알림", async () => (await r.q("root.querySelector('.copy').textContent")) === "복사했습니다", 5000).catch(() => {});
  check("복사하면 알려 준다", (await r.q("root.querySelector('.copy').textContent")) === "복사했습니다");
  const clip = await p.eval("navigator.clipboard.readText().catch((e) => 'ERR ' + e.message)");
  check("마지막 답이 Markdown 그대로 복사된다", /^조각1 조각2/.test(clip), clip.slice(0, 80));

  await r.click(".again"); // '다시 만들기'
  await waitFor("다시 만들기 요청", () => readRequests.length === 5, 10000).catch(() => {});
  await r.done();
  check("다시 만들기는 처음부터 새로 받는다", readRequests[4]?.body.messages.length === 2 && /가짜 요약 2번째 답/.test(await r.text()), await r.text());
  check("앞선 질문과 답은 지운다", (await r.states())?.length === 1 && (await r.q("root.querySelectorAll('.question').length")) === 0);

  // ===== [7] 닫기 · 다시 열기 =====
  await step("[7] 닫기와 다시 열기", p);
  await r.click(".close");
  check("✕ 로 닫힌다", !(await r.isOpen()));
  check("닫으면 페이지에 아무것도 남지 않는다", (await p.eval("document.querySelectorAll('.dualtr-panel-host').length")) === 0);
  await command("summarize-page", url);
  await waitFor("다시 열림", () => r.isOpen(), 10000);
  await sleep(600);
  check("다시 열면 받아 둔 답이 그대로 있다 (다시 묻지 않는다)", /가짜 요약 2번째 답/.test(await r.text()) && readRequests.length === 5, String(readRequests.length));
  await key(p, "Escape", "Escape", 27);
  check("Esc 로 닫힌다", !(await r.isOpen()));
  check("Esc 도 페이지로 새지 않는다", (await p.eval("window.__pageKeys.length")) === 0, await p.eval("JSON.stringify(window.__pageKeys)"));

  // ===== [8] 팝업 · 우클릭 메뉴 =====
  await step("[8] 팝업 단추와 우클릭 메뉴로 열기", p);
  const tabId = await tabIdOf(url);
  const popup = await openPage(popupUrl(tabId));
  check("팝업에 요약·분석 단추가 있다", (await popup.eval("[document.querySelector('#summary')?.textContent, document.querySelector('#analysis')?.textContent].join('/')")) === "이 글 요약/이 글 분석");
  await popup.eval("(document.querySelector('#analysis').click(), true)");
  await waitFor("팝업에서 연 패널", () => r.isOpen(), 10000).catch(() => {});
  check("팝업의 '이 글 분석'으로 패널이 분석 탭으로 열린다", (await r.selected()) === "analysis", String(await r.selected()));
  await popup.close().catch(() => {}); // 팝업은 스스로 닫힌다 (탭으로 열었을 때는 남을 수 있다)
  await p.front();
  await r.click(".close");

  const menus = await cdp.evaluate(worker, "Promise.all(['dualtr-summary', 'dualtr-analysis'].map((id) => chrome.contextMenus.update(id, {}).then(() => true, () => false)))");
  check("우클릭 메뉴에 두 항목이 등록돼 있다", menus.every(Boolean), JSON.stringify(menus));
  await contextMenu("dualtr-summary", url);
  await waitFor("우클릭 메뉴로 연 패널", () => r.isOpen(), 10000).catch(() => {});
  check("우클릭 메뉴의 '이 글 요약'으로 열린다", (await r.selected()) === "summary", String(await r.selected()));
  await command("analyze-page", url);
  await sleep(500);
  check("열려 있을 때 분석 명령을 주면 분석 탭으로 바뀐다 (패널은 하나)", (await r.selected()) === "analysis" && (await p.eval("document.querySelectorAll('.dualtr-panel-host').length")) === 1);

  // 글의 일부를 고르고 오른쪽 클릭 → 그 부분 묻기
  const beforeAsk = readRequests.length;
  await contextMenu("dualtr-ask", url, { selectionText: "state has to live in storage" });
  await waitFor("묻기 탭", async () => (await r.selected()) === "ask", 10000).catch(() => {});
  const quoteShown = () => r.q("(() => { const box = root.querySelector('.quote'); return box.hidden ? null : box.querySelector('.quotetext').textContent; })()");
  check("'선택한 부분 묻기'는 묻기 탭을 열고 고른 부분을 보여 준다", (await r.selected()) === "ask" && (await quoteShown()) === "state has to live in storage", `${await r.selected()} ${await quoteShown()}`);
  await sleep(400);
  check("묻기 탭은 묻기 전에 모델을 부르지 않고, 질문 칸에 초점이 있다", readRequests.length === beforeAsk && (await r.q("root.activeElement === root.querySelector('.ask textarea')")) === true, String(readRequests.length - beforeAsk));
  await r.click(".ask button"); // 아무것도 적지 않고 묻는다
  await waitFor("묻기 요청", () => readRequests.length > beforeAsk, 10000).catch(() => {});
  await r.done();
  const askedPart = readRequests[beforeAsk]?.first ?? "";
  check("고른 부분과 글을 함께 보내고, 비워 두면 설명해 달라고 한다", askedPart.includes("BODYMARK1") && askedPart.includes("<passage>\nstate has to live in storage\n</passage>") && askedPart.includes("Explain this passage"), askedPart.slice(-300));
  check("물은 뒤에는 고른 부분이 질문에 붙고 칸에서 사라진다", (await quoteShown()) === null && (await r.q("root.querySelector('.question .quoted')?.textContent")) === "state has to live in storage");
  await r.click(".again");
  check("'처음부터 다시 묻기'는 대화를 비운다 (모델을 부르지 않는다)", (await r.q("root.querySelectorAll('.question, .answer').length")) === 0 && readRequests.length === beforeAsk + 1);

  // 링크 위에서 오른쪽 클릭 → 그 링크의 글
  const linkMenus = await cdp.evaluate(worker, "Promise.all(['dualtr-link-summary', 'dualtr-link-analysis', 'dualtr-link-insight'].map((id) => chrome.contextMenus.update(id, {}).then(() => true, () => false)))");
  check("링크용 메뉴 세 항목이 등록돼 있다", linkMenus.every(Boolean), JSON.stringify(linkMenus));
  const linkUrl = origin + "/article-div.html?opened=link";
  const beforeLink = readRequests.length;
  await contextMenu("dualtr-link-analysis", url, { linkUrl });
  const linked = await pageAt(linkUrl);
  const lk = reader(linked);
  await waitFor("링크의 글에 뜬 패널", () => lk.isOpen(), 15000).catch(() => {});
  await waitFor("링크의 글 요청", () => readRequests.length > beforeLink, 10000).catch(() => {});
  check("링크의 글을 새 탭에 열고 그 글을 분석한다", (await lk.selected()) === "analysis" && readRequests[beforeLink]?.first.includes("DIVMARK1"), `${await lk.selected()} ${readRequests[beforeLink]?.first.slice(0, 200)}`);
  check("보던 탭은 그대로 있다", (await p.eval("location.href")) === url);
  await linked.close();
  await contextMenu("dualtr-link-summary", url, { linkUrl: "javascript:window.__opened=1" });
  await sleep(500);
  check("http(s) 가 아닌 링크는 열지 않는다", (await p.eval("typeof window.__opened")) === "undefined");
  await p.close();

  // ===== [9] 번역과 함께 =====
  const tUrl = origin + "/article.html?translated";
  const t = await openPage(tUrl);
  const tr = reader(t);
  await step("[9] 번역이 켜진 글에서", t);
  await clickAction(tUrl);
  await waitFor("번역", () => t.eval("/가짜 번역/.test(document.querySelector('#b1 .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? '')"), 20000);
  await forget(); // 같은 글의 답을 앞에서 받아 뒀다: 무엇을 보내는지 보려면 기억을 지워야 요청이 나간다
  const before = readRequests.length;
  await command("summarize-page", tUrl);
  await waitFor("패널", () => tr.isOpen(), 10000);
  await tr.done();
  const withTranslation = readRequests[before];
  check("원문만 보내고, 붙여 둔 번역문은 보내지 않는다", withTranslation?.first.includes("BODYMARK1") && !withTranslation.first.includes("가짜 번역"), withTranslation?.first.slice(0, 300));
  await sleep(1500);
  check(
    "패널 안의 글은 번역 대상이 아니다",
    (await tr.q("root.querySelectorAll('.dualtr-wrapper, [data-dualtr-state]').length")) === 0 &&
      translateRequests.every((body) => !body.messages.at(-1).content.includes("가짜 요약")),
  );
  check("패널을 열어도 붙어 있던 번역문은 그대로다", await t.eval("/가짜 번역/.test(document.querySelector('#b3 .dualtr-wrapper')?.textContent ?? '')"));
  await t.close();

  // ===== [10] 여러 모양의 페이지 =====
  const dUrl = origin + "/article-div.html";
  const d = await openPage(dUrl);
  await step("[10] 의미 태그가 없는 블로그 (div 뿐)", d);
  let n = readRequests.length;
  await command("summarize-page", dUrl);
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  const div = readRequests[n];
  check("본문 문단을 찾아 보낸다", ["DIVMARK1", "DIVMARK2", "DIVMARK3"].every((mark) => div?.first.includes(mark)), div?.first.slice(0, 200));
  check("메뉴·댓글·사이드바는 보내지 않는다", ["MENUMARK", "REPLYMARK", "ASIDEMARK"].every((mark) => !div?.first.includes(mark)), div?.first);
  check("제목은 페이지 정보(og:title)에서 가져온다", div?.first.includes("Title: Notes on batching requests\n"), div?.first.slice(0, 80));
  await d.close();

  const oUrl = origin + "/article-old.html";
  const o = await openPage(oUrl);
  await step("     옛날식 페이지 (표, br 로 나눈 문단, 줄마다 나뉜 코드)", o);
  n = readRequests.length;
  await command("summarize-page", oUrl);
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  const old = readRequests[n]?.first ?? "";
  check("br 두 개로 나눈 문단을 따로 보낸다", /BRMARK1[^\n]+\n\nBRMARK2[^\n]+\n\nBRMARK3/.test(old), old.slice(0, 400));
  check("br 하나는 같은 문단으로 잇는다", /BRMARK3 A short line LINEMARK that continues/.test(old), old);
  check("코드 블록은 줄을 살려 한 덩어리로 보낸다", old.includes("```\nCODELINE1 first();\nCODELINE2 second();\nCODELINE3 third();\n```"), old);
  check("코드 뒤의 글도 이어서 보낸다", old.includes("BRMARK4"));
  check("사이트 이름이 아니라 글 제목을 제목으로 삼는다", old.includes("Title: Why plain pages last\n"), old.slice(0, 80));
  await o.close();

  const cUrl = origin + "/article-comments.html";
  const c = await openPage(cUrl);
  await step("     댓글이 본문보다 훨씬 긴 페이지", c);
  n = readRequests.length;
  await command("summarize-page", cUrl);
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  const talk = readRequests[n]?.first ?? "";
  check("댓글이 훨씬 길어도 글쓴이의 글을 빼놓지 않는다", talk.includes("LEADMARK1") && talk.includes("LEADMARK2") && talk.indexOf("LEADMARK2") < talk.indexOf("TALKMARK1"), talk.slice(0, 400));
  check("메뉴와 바닥글은 보내지 않는다", !talk.includes("NAVMARK") && !talk.includes("AFTERMARK"), talk);
  await c.close();

  // 댓글을 알아볼 수 있는 페이지: 제목("댓글과 토론")이나 상자의 이름으로
  const extractAt = async (path) => {
    const page = await openPage(origin + path);
    await step(`     ${path}`, page);
    const at = readRequests.length;
    await command("summarize-page", origin + path);
    await waitFor("요청", () => readRequests.length > at, 10000).catch(() => {});
    originShown = await reader(page).q("(() => { const link = root.querySelector('.origin'); return link.hidden ? null : [link.textContent, link.href, link.rel]; })()");
    await page.close();
    return readRequests[at]?.first ?? "";
  };
  let originShown = null;
  for (const path of ["/article-thread.html", "/article-thread.html?named"]) {
    const thread = await extractAt(path);
    check("소개 글의 원래 글로 가는 링크가 패널에 보인다", JSON.stringify(originShown) === JSON.stringify(["원래 글: editor.example.com", "https://editor.example.com/blog/focus?utm_source=board", "noopener noreferrer"]), JSON.stringify(originShown));
    check("댓글은 빼고 본문만 보낸다", thread.includes("POSTMARK1") && thread.includes("POSTMARK5") && !thread.includes("REPLYMARK"), thread.slice(0, 500));
  }
  for (const path of ["/article-thread.html?ask", "/article-thread.html?ask&named"]) {
    const thread = await extractAt(path);
    check("본문이 한 줄뿐인 질문 글은 토론을 읽는다", thread.includes("REPLYMARK1 ") && thread.includes("REPLYMARK30"), thread.slice(0, 500));
  }

  // 원래 글까지 읽기. 다른 사이트처럼 보이게 같은 서버를 localhost 라는 이름으로 부른다.
  const elsewhere = origin.replace("127.0.0.1", "localhost") + "/article-div.html?opened=original";
  const bUrl = `${origin}/article-thread.html?source=${encodeURIComponent(elsewhere)}`;
  const board = await openPage(bUrl);
  await step("     소개 글에서 원래 글까지 읽기", board);
  const br = reader(board);
  await command("summarize-page", bUrl);
  await waitFor("패널", () => br.isOpen(), 10000);
  await br.done();
  const beforeOriginal = readRequests.length;
  const tabsOpen = () => cdp.evaluate(worker, "chrome.tabs.query({}).then((tabs) => tabs.length)");
  const tabsBefore = await tabsOpen();
  await br.click(".originread");
  await waitFor("원래 글로 다시 요약", () => readRequests.length > beforeOriginal, 20000).catch(() => {});
  await br.done();
  const both = readRequests[beforeOriginal]?.first ?? "";
  check("소개 글 뒤에 원래 글을 이어 보내고 두 부분임을 알린다", both.includes("POSTMARK1") && both.indexOf("DIVMARK1") > both.indexOf("POSTMARK5") && both.includes("two parts") && !both.includes("REPLYMARK"), both.slice(0, 300));
  await waitFor("뒤쪽 탭 닫힘", async () => (await tabsOpen()) === tabsBefore, 5000).catch(() => {});
  check("원래 글을 읽으려고 연 탭은 닫고, 보던 탭은 그대로다", (await tabsOpen()) === tabsBefore && (await board.eval("location.href")) === bUrl && (await br.q("root.querySelector('.originstate').textContent")) === "함께 읽었습니다.", `${await tabsOpen()} / ${tabsBefore} ${await br.q("root.querySelector('.originrow').innerText")}`);
  check("답은 새로 받은 것 하나다", (await br.states()).length === 1 && readRequests.length === beforeOriginal + 1);
  await board.close();

  const deadSource = `${origin}/article-thread.html?source=${encodeURIComponent(elsewhere.replace("article-div", "empty"))}`;
  const lost = await openPage(deadSource);
  await step("     원래 글에 본문이 없을 때", lost);
  const lostReader = reader(lost);
  await command("summarize-page", deadSource);
  await waitFor("패널", () => lostReader.isOpen(), 10000);
  await lostReader.done();
  await lostReader.click(".originread");
  await waitFor("실패 안내", async () => /읽지 못했습니다/.test(await lostReader.q("root.querySelector('.originstate').textContent")), 20000).catch(() => {});
  check("읽지 못하면 그렇게 알리고, 있던 답은 그대로 둔다", /읽지 못했습니다/.test(await lostReader.q("root.querySelector('.originstate').textContent")) && JSON.stringify(await lostReader.states()) === '["done"]');
  await lost.close();

  const fUrl = origin + "/article-frame.html";
  const f = await openPage(fUrl);
  const fr = reader(f);
  await step("     본문이 iframe 안에 있는 블로그", f);
  await forget(); // 같은 글의 답을 앞에서 받아 뒀다: 무엇을 보내는지 보려면 기억을 지워야 요청이 나간다
  n = readRequests.length;
  await command("summarize-page", fUrl);
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  const framed = readRequests[n];
  check("iframe 안의 본문을 읽어 보낸다", !!framed?.first.includes("BODYMARK2") && !framed.first.includes("SHELLMARK") && !framed.first.includes("COMMENTMARK"), framed?.first.slice(0, 200));
  check("패널은 바깥 페이지에 하나만 뜬다", (await fr.isOpen()) && (await f.eval("document.querySelector('iframe').contentDocument.querySelectorAll('.dualtr-panel-host').length")) === 0);
  check("제목은 그 글의 제목이다", (await fr.q("root.querySelector('.title').textContent")) === "How service workers stay alive");
  await fr.done();
  await fr.click(".close");
  await command("summarize-page", fUrl);
  await waitFor("다시 열림", () => fr.isOpen(), 10000);
  await sleep(1200);
  check("iframe 글도 다시 열면 받아 둔 답을 보여 준다 (다시 묻지 않는다)", readRequests.length === n + 1 && /가짜 요약/.test(await fr.text()), String(readRequests.length - n));
  await f.close();

  const eUrl = origin + "/empty.html";
  const e = await openPage(eUrl);
  const er = reader(e);
  await step("     본문이 없는 페이지 (로그인 화면)", e);
  n = readRequests.length;
  await command("summarize-page", eUrl);
  await waitFor("패널", () => er.isOpen(), 10000);
  await waitFor("안내", async () => /찾지 못했습니다/.test((await er.text()) || ""), 10000).catch(() => {});
  check("본문을 찾지 못했다고 알려 준다", /이 페이지에서 요약할 본문을 찾지 못했습니다/.test(await er.text()), await er.text());
  check("모델에게 묻지 않는다", readRequests.length === n);
  check("질문 칸은 꺼져 있고, 단추는 '다시 읽기'다", (await er.q("root.querySelector('.ask textarea').disabled")) && (await er.againLabel()) === "다시 읽기" && !(await er.q("root.querySelector('.again').disabled")), await er.againLabel());
  const lateArticle = `(() => {
    const el = document.createElement('article');
    el.innerHTML = '<h1>A post that arrived late</h1>' +
      '<p>LATEMARK This article was put on the page a moment after it opened, the way many sites load their text, and it is long enough to count as a body.</p>'.repeat(3);
    document.body.append(el);
  })()`;
  await e.eval(lateArticle);
  await er.click(".again");
  await waitFor("다시 읽은 뒤 요청", () => readRequests.length > n, 10000).catch(() => {});
  check("글이 뜬 뒤 '다시 읽기'를 누르면 요약한다", !!readRequests[n]?.first.includes("LATEMARK"));
  await e.close();

  const e2Url = origin + "/empty.html?reopen";
  const e2 = await openPage(e2Url);
  const e2r = reader(e2);
  await step("     글이 조금 늦게 뜨는 페이지", e2);
  n = readRequests.length;
  await command("summarize-page", e2Url);
  await waitFor("패널", () => e2r.isOpen(), 10000);
  await sleep(900);
  check("바로 포기하지 않고 '읽는 중'으로 기다린다", /본문을 읽는 중/.test((await e2r.text()) || ""), await e2r.text());
  await e2.eval(lateArticle);
  await waitFor("늦게 뜬 글 요청", () => readRequests.length > n, 8000).catch(() => {});
  check("기다리는 사이에 글이 뜨면 누르지 않아도 요약한다", !!readRequests[n]?.first.includes("LATEMARK"));
  await e2.close();

  const e3Url = origin + "/empty.html?again";
  const e3 = await openPage(e3Url);
  const e3r = reader(e3);
  n = readRequests.length;
  await command("summarize-page", e3Url);
  await waitFor("안내", async () => /찾지 못했습니다/.test((await e3r.text()) || ""), 10000).catch(() => {});
  await e3r.click(".close");
  await e3.eval(lateArticle);
  await command("summarize-page", e3Url);
  await waitFor("다시 열어 요청", () => readRequests.length > n, 10000).catch(() => {});
  check("못 찾았던 페이지도 다시 열면 다시 읽는다", !!readRequests[n]?.first.includes("LATEMARK"));
  await e3.close();

  const lUrl = origin + "/article.html?long";
  const l = await openPage(lUrl);
  const lr = reader(l);
  await step("     아주 긴 글, 그리고 같은 탭에서 다른 글로", l);
  await l.eval(`(() => {
    const article = document.querySelector('article');
    for (let i = 0; i < 1000; i++) {
      const el = document.createElement('p');
      el.textContent = 'LONG' + i + ' ' + 'This paragraph exists only to make the article far longer than the limit allows. '.repeat(2);
      article.append(el);
    }
  })()`);
  n = readRequests.length;
  await command("summarize-page", lUrl);
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  await lr.done();
  const long = readRequests[n];
  check("한도까지만 보낸다 (문단 경계에서 자른다)", long?.first.length > 100000 && long.first.length < 122000 && long.first.includes("LONG0 ") && !long.first.includes("LONG999 "), String(long?.first.length));
  check("잘렸다는 것을 모델에게 알린다", /cut off/.test(long?.first ?? ""));
  check("잘렸다는 것을 화면에도 알린다", /앞부분 [\d,]+자만 읽었습니다 \(전체 [\d,]+자\)/.test(await lr.q("root.querySelector('.meta').textContent")), await lr.q("root.querySelector('.meta').textContent"));

  // 긴 답: 읽는 자리를 건드리지 않는다
  const scrollState = () => lr.q("(() => { const s = root.querySelector('.scroll'); return { top: Math.round(s.scrollTop), overflow: s.scrollHeight - s.clientHeight }; })()");
  const longAnswer = await scrollState();
  check("답이 길어도 처음부터 읽을 수 있게 맨 위에 머문다", longAnswer.overflow > 200 && longAnswer.top === 0, JSON.stringify(longAnswer));
  await lr.click("[data-mode=analysis]");
  await lr.done();
  await lr.q("(root.querySelector('.scroll').scrollTop = 300, true)");
  await lr.click("[data-mode=summary]"); // 받아 둔 긴 답
  await sleep(300);
  check("다른 탭으로 바꾸면 그 답의 맨 위부터 보여 준다", (await scrollState()).top === 0 && (await scrollState()).overflow > 200, JSON.stringify(await scrollState()));
  await lr.q("(() => { const t = root.querySelector('.ask textarea'); t.value = '긴 답 뒤에 묻는 질문'; t.dispatchEvent(new Event('input', { bubbles: true })); root.querySelector('.ask button').click(); return true; })()");
  await lr.done(2);
  await sleep(300);
  const questionAt = await lr.q("(() => { const s = root.querySelector('.scroll').getBoundingClientRect(); const q = root.querySelector('.question').getBoundingClientRect(); return { top: Math.round(q.top - s.top), bottom: Math.round(s.bottom - q.bottom) }; })()");
  check("이어 물으면 그 질문과 답이 보이는 자리로 옮긴다", questionAt.top >= 0 && questionAt.bottom > 40, JSON.stringify(questionAt));

  // 한 페이지짜리 사이트: 새로고침 없이 주소와 글이 바뀐다
  await l.eval(`(() => {
    history.pushState({}, '', '/article.html?next');
    document.querySelector('article').innerHTML = '<h1>A different post</h1>' +
      '<p>NEXTMARK The page swapped its article without reloading, the way single page sites do, so the old summary no longer applies.</p>'.repeat(4);
  })()`);
  n = readRequests.length;
  await command("summarize-page", origin + "/article.html?next");
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  await lr.done();
  check("주소가 바뀌면 새 글을 읽어 새로 요약한다", !!readRequests[n]?.first.includes("NEXTMARK") && !readRequests[n].first.includes("BODYMARK1") && (await lr.q("root.querySelector('.title').textContent")) === "A different post", readRequests[n]?.first.slice(0, 120));
  await l.close();

  // ===== 확장을 올리기 전부터 열려 있던 탭 =====
  await step("     확장을 올리기 전부터 열려 있던 탭", initialPage);
  const ir = reader(initialPage);
  await forget(); // 같은 글의 답을 앞에서 받아 뒀다: 무엇을 보내는지 보려면 기억을 지워야 요청이 나간다
  n = readRequests.length;
  await command("summarize-page", origin + "/article.html?early");
  await waitFor("패널", () => ir.isOpen(), 10000).catch(() => {});
  await waitFor("요청", () => readRequests.length > n, 10000).catch(() => {});
  check("새로고침 없이도 열리고 요약한다", (await ir.isOpen()) && !!readRequests[n]?.first.includes("BODYMARK1"));
  await initialPage.close();

  // ===== 같은 글을 다시 열 때 =====
  await selectModel("fake", "fake-gpt");
  const memoryUrl = origin + "/article.html?memory";
  const mem = await openPage(memoryUrl);
  const rm = reader(mem);
  await step("[10-2] 같은 글을 다시 열면 앞서 만든 답을 바로 보여 준다", mem);
  await command("summarize-page", memoryUrl);
  await waitFor("패널 열림", () => rm.isOpen(), 10000);
  await rm.done();
  await rm.click(".again"); // 다시 만들기: 이 글의 답을 지금 새로 받아 둔다
  await waitFor("새 요청", async () => ((await rm.states()) || []).includes("streaming"), 10000).catch(() => {});
  await rm.done();
  const freshAnswer = await rm.q("root.querySelector('.answer').innerText");
  const requestsAfterFresh = readRequests.length;
  check("'다시 만들기'로 받은 답에는 '앞서 만든 답' 알림이 없다", (await rm.q("!!root.querySelector('.cached')")) === false);

  await mem.eval("location.reload()");
  await waitFor("새로고침", () => mem.eval(`document.readyState === 'complete' && !${ROOT}`), 10000);
  await sleep(500);
  await command("summarize-page", memoryUrl);
  await waitFor("패널 열림", () => rm.isOpen(), 10000);
  await rm.done();
  await waitFor("답이 그려짐", async () => ((await rm.q("root.querySelector('.answer')?.innerText.length")) || 0) > 0, 5000).catch(() => {});
  check("새로고침한 뒤 다시 열면 모델에 묻지 않는다", readRequests.length === requestsAfterFresh, String(readRequests.length - requestsAfterFresh));
  const again = await rm.q("root.querySelector('.answer').innerText");
  check("앞서 받은 답이 그대로 보인다", again.startsWith(freshAnswer.trim()) && freshAnswer.trim().length > 20, `${again.slice(0, 80)} / ${freshAnswer.slice(0, 80)}`);
  check("'앞서 만든 답'이라고 알려 준다", /앞서 만든 답/.test((await rm.q("root.querySelector('.cached')?.textContent")) || ""));
  check("쓰는 모델 이름은 그대로 보인다", (await rm.q("root.querySelector('.model').textContent")) === "fake-gpt");

  await rm.click(".again");
  await waitFor("새 요청", async () => readRequests.length > requestsAfterFresh, 10000).catch(() => {});
  await rm.done();
  check("'다시 만들기'를 누르면 새로 받는다", readRequests.length === requestsAfterFresh + 1, String(readRequests.length - requestsAfterFresh));
  check("새로 받은 답에는 알림이 없다", (await rm.q("!!root.querySelector('.cached')")) === false);

  const requestsBeforeAnalysis = readRequests.length;
  await rm.click("[data-mode=analysis]");
  await waitFor("분석 요청", async () => readRequests.length > requestsBeforeAnalysis, 10000).catch(() => {});
  await rm.done();
  await selectModel("fake", "fake-mini");
  const other = await openPage(origin + "/article.html?memory-other-model");
  const ro = reader(other);
  const requestsBeforeOther = readRequests.length;
  await other.front();
  await command("summarize-page", origin + "/article.html?memory-other-model");
  await waitFor("패널 열림", () => ro.isOpen(), 10000);
  await waitFor("다른 모델로 요청", async () => readRequests.length > requestsBeforeOther, 10000).catch(() => {});
  await ro.done();
  check("모델을 바꾸면 그 모델로 새로 받는다", readRequests.length === requestsBeforeOther + 1 && readRequests.at(-1).body.model === "fake-mini", String(readRequests.length - requestsBeforeOther));
  await other.close();
  await mem.close();

  // ===== [11] 오류 =====
  const xUrl = origin + "/article.html?dead";
  const x = await openPage(xUrl);
  const xr = reader(x);
  await step("[11] 모델 서버에 닿지 않을 때", x);
  await selectModel("dead", "ghost-model");
  n = readRequests.length;
  await command("summarize-page", xUrl);
  await waitFor("패널", () => xr.isOpen(), 10000);
  await waitFor("오류 안내", () => xr.q("!!root.querySelector('.error')"), 20000).catch(() => {});
  const errorText = await xr.q("root.querySelector('.error p')?.textContent ?? null");
  check("오류와 서버 주소를 알려 준다", /연결할 수 없습니다/.test(errorText ?? "") && errorText.includes(deadOrigin), String(errorText));
  check("'쓰는 중' 표시가 남지 않고 단추가 돌아온다", (await xr.states())?.[0] === "error" && (await xr.againLabel()) === "다시 만들기", JSON.stringify(await xr.states()));
  await selectModel("fake", "fake-mini");
  await forget(); // 같은 글의 답을 앞에서 받아 뒀다: 무엇을 보내는지 보려면 기억을 지워야 요청이 나간다
  await xr.click(".retry");
  await waitFor("다시 시도 요청", () => readRequests.length > n, 10000).catch(() => {});
  await xr.done();
  check("다른 모델을 고르고 '다시 시도'를 누르면 그 모델로 답한다", readRequests[n]?.body.model === "fake-mini" && /가짜 요약/.test(await xr.text()) && !(await xr.q("!!root.querySelector('.error')")), await xr.text());
  check("모델 이름도 바뀐다", (await xr.q("root.querySelector('.model').textContent")) === "fake-mini");
  await x.close();

  // ===== [12] 번역 모델과 분석 모델을 따로 =====
  // 문단 번역은 번역 모델(selected)로, 읽기 패널은 분석 모델(selectedRead)로 간다. 팝업의 두 줄에서 따로 고른다.
  {
    const twin = { id: "twin", name: "쌍둥이", baseUrl: origin + "/v1", apiKey: "test-key", body: {}, models: ["fake-gpt", "fake-mini"] };
    const splitServers = [...servers, twin]; // 같은 이름의 모델이 두 서버에 있다
    const store = (settings) => cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify({ servers: splitServers, ...settings })} })`);
    const stored = () => cdp.evaluate(worker, "chrome.storage.local.get('settings').then((s) => s.settings)");
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const isChoice = (value, serverId, model) => value?.serverId === serverId && value?.model === model; // 저장소는 키 순서를 바꿔 돌려준다

    const sUrl = origin + "/article.html?split";
    const s = await openPage(sUrl);
    const sr = reader(s);
    await step("[12] 번역 모델과 분석 모델을 따로 고른다", s);
    await store({ selected: { serverId: "fake", model: "fake-gpt" }, selectedRead: { serverId: "fake", model: "fake-mini" } });
    await forget(); // 같은 글의 번역과 요약을 앞에서 받아 뒀다
    const sTab = await clickAction(sUrl);
    await waitFor("번역", () => s.eval("/가짜 번역/.test(document.querySelector('#b1 .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? '')"), 20000).catch(() => {});
    check("문단 번역은 번역 모델로 간다", translateRequests.at(-1)?.model === "fake-gpt", String(translateRequests.at(-1)?.model));
    await command("summarize-page", sUrl);
    await waitFor("패널", () => sr.isOpen(), 10000);
    await sr.done();
    check(
      "요약은 분석 모델로 가고, 패널에 그 모델 이름이 보인다",
      readRequests.at(-1)?.body.model === "fake-mini" && (await sr.q("root.querySelector('.model').textContent")) === "fake-mini",
      `${readRequests.at(-1)?.body.model} / ${await sr.q("root.querySelector('.model').textContent")}`,
    );

    // 팝업의 두 줄
    let popup2 = await openPage(popupUrl(sTab));
    const roles = () =>
      popup2.eval(`(() => {
        const text = (role) => document.querySelector('#roles [data-role=' + role + '] .role-model')?.textContent ?? null;
        return { pressed: document.querySelector('#roles [aria-pressed=true]')?.dataset.role ?? null, translate: text('translate'), read: text('read') };
      })()`);
    const radios = () => popup2.eval(`[...document.querySelectorAll('input[name=model]')].map((r) => r.dataset.server + '/' + r.value + (r.checked ? '*' : ''))`);
    const checked = async () => ((await radios()) || []).filter((entry) => entry.endsWith("*"));
    const serverStatus = (id) => popup2.eval(`document.querySelector('[data-server=${id}] .status')?.textContent ?? null`);
    const press = (role) => popup2.eval(`(document.querySelector('#roles [data-role=${role}]')?.click(), true)`);
    const pick = (serverId, model) => popup2.eval(`(document.querySelector('input[name=model][data-server="${serverId}"][value="${model}"]')?.click(), true)`);
    const listReady = () => waitFor("팝업 모델 목록", async () => (await serverStatus("twin")) === "연결됨", 15000).catch(() => {});
    const savedAs = (key, serverId, model) =>
      waitFor("선택 저장", async () => isChoice((await stored())?.[key], serverId, model), 5000).catch(() => {});
    const toast = () => s.eval("!!document.querySelector('.dualtr-toast')");

    await listReady();
    check("팝업에 두 줄이 있고, 번역 쪽이 눌려 있다", same(await roles(), { pressed: "translate", translate: "fake-gpt", read: "fake-mini" }), JSON.stringify(await roles()));
    check("선택 표시는 번역 모델 하나에만 붙는다 (같은 이름의 다른 서버 모델에는 없다)", same(await checked(), ["fake/fake-gpt*"]), JSON.stringify(await checked()));
    await press("read");
    check("분석 줄을 누르면 목록이 분석 모델을 보여 준다", (await roles())?.pressed === "read" && same(await checked(), ["fake/fake-mini*"]), `${JSON.stringify(await roles())} ${JSON.stringify(await checked())}`);

    await pick("dead", "ghost-model");
    await savedAs("selectedRead", "dead", "ghost-model");
    const afterRead = await stored();
    check(
      "분석 줄이 눌린 채 모델을 고르면 분석 모델만 바뀐다",
      isChoice(afterRead?.selectedRead, "dead", "ghost-model") && isChoice(afterRead?.selected, "fake", "fake-gpt") && (await roles())?.read === "ghost-model",
      `${JSON.stringify(afterRead?.selected)} ${JSON.stringify(afterRead?.selectedRead)} ${JSON.stringify(await roles())}`,
    );
    await sleep(1000);
    check("분석 모델을 바꿔도 번역 중인 탭은 그대로다", (await badge(sTab)) === "ON" && !(await toast()), `${await badge(sTab)} ${await toast()}`);

    // 번역 모델을 닿지 않는 서버로 바꾸면 멈춘다. 그 뒤 분석 모델을 바꿔도 멈춘 번역은 이어지지 않는다.
    await press("translate");
    await pick("dead", "ghost-model");
    await savedAs("selected", "dead", "ghost-model");
    await s.front();
    await s.eval(`(() => {
      const el = document.createElement('p');
      el.id = 'after-switch';
      el.textContent = 'A sentence added after the reader switched to a server that is turned off.';
      document.querySelector('article').prepend(el);
      el.scrollIntoView();
      return true;
    })()`);
    await waitFor("번역 멈춤", async () => (await badge(sTab)) === "!", 20000).catch(() => {});
    check("번역 모델이 닿지 않는 서버면 번역이 멈춘다", (await badge(sTab)) === "!" && (await toast()), `${await badge(sTab)} ${await toast()}`);
    // 이어졌다가 꺼진 서버에 막혀 다시 멈추면 안내가 새로 만들어진다. 그래서 "같은 안내가 그대로 남아 있는지"를 본다.
    await s.eval("(document.querySelector('.dualtr-toast').dataset.mark = 'before', true)");
    const sameToast = () => s.eval("document.querySelector('.dualtr-toast')?.dataset.mark === 'before'");
    await press("read");
    await pick("fake", "fake-mini");
    await savedAs("selectedRead", "fake", "fake-mini");
    await sleep(1500);
    check("분석 모델을 바꿔도 멈춘 번역은 이어지지 않는다", (await badge(sTab)) === "!" && (await sameToast()), `${await badge(sTab)} ${await sameToast()}`);
    await press("translate");
    await pick("fake", "fake-gpt");
    await savedAs("selected", "fake", "fake-gpt");
    await s.front();
    await waitFor("이어서 번역", () => s.eval("/가짜 번역/.test(document.querySelector('#after-switch .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? '')"), 20000).catch(() => {});
    check("번역 모델을 바꾸면 이어서 번역한다", (await badge(sTab)) === "ON" && !(await toast()), `${await badge(sTab)} ${await toast()}`);

    // 팝업을 다시 열면 늘 번역 쪽이 눌려 있다 (전처럼 목록에서 바로 누르면 번역 모델이 바뀐다)
    await press("read");
    await popup2.close().catch(() => {});
    popup2 = await openPage(popupUrl(sTab));
    await listReady();
    check("분석을 눌러 둔 채 닫았다 열어도 번역 쪽이 눌려 있다", (await roles())?.pressed === "translate" && same(await checked(), ["fake/fake-gpt*"]), `${JSON.stringify(await roles())} ${JSON.stringify(await checked())}`);

    // 모델 목록이 오기 전에 분석 줄을 눌렀을 때: 목록이 온 뒤에 다시 그린 목록도 분석 모델을 표시한다
    await popup2.close().catch(() => {});
    modelsDelayMs = 2500;
    popup2 = await openPage(popupUrl(sTab));
    await press("read");
    const early = await serverStatus("twin");
    await listReady();
    modelsDelayMs = 0;
    check("목록이 오기 전에 분석 줄을 눌렀다", early === "확인 중…", String(early));
    check("늦게 온 목록도 눌린 쪽(분석)의 선택을 표시한다", (await roles())?.pressed === "read" && same(await checked(), ["fake/fake-mini*"]), `${JSON.stringify(await roles())} ${JSON.stringify(await checked())}`);

    // 모델 이름이 길어도 두 줄은 팝업 너비 안에 있다 (이름은 말줄임으로 줄인다)
    await popup2.close().catch(() => {});
    const longName = "a-model-with-a-very-long-name-that-does-not-fit-in-the-popup-2026-12";
    await store({ selected: { serverId: "fake", model: "fake-gpt" }, selectedRead: { serverId: "fake", model: longName } });
    popup2 = await openPage(popupUrl(sTab));
    await listReady();
    const fit = await popup2.eval(`(() => {
      const body = document.body.getBoundingClientRect();
      const rows = [...document.querySelectorAll('#roles button')].map((b) => b.getBoundingClientRect());
      const style = getComputedStyle(document.body);
      const inner = body.right - parseFloat(style.paddingRight);
      return { read: document.querySelector('#roles [data-role=read] .role-model').textContent, over: rows.map((r) => Math.round(r.right - inner)) };
    })()`);
    check("긴 모델 이름도 두 줄이 팝업 너비를 넘지 않는다", fit?.read === longName && fit.over.every((px) => px <= 0), JSON.stringify(fit));
    await popup2.close().catch(() => {});
    await s.close();

    // 모델을 아직 하나도 고르지 않았을 때 (새로 설치, "기본값으로"): 아무것도 고르지 않은 채 저장된 설정
    await store({ selected: { serverId: "fake", model: "" }, selectedRead: { serverId: "fake", model: "" } });
    const nUrl = origin + "/article.html?nomodel";
    const np = await openPage(nUrl);
    const nr = reader(np);
    current = np;
    popup2 = await openPage(popupUrl(await tabIdOf(nUrl)));
    await listReady();
    check("고른 모델이 없으면 두 줄에 — 가 보이고 선택 표시가 없다", same(await roles(), { pressed: "translate", translate: "—", read: "—" }) && same(await checked(), []), `${JSON.stringify(await roles())} ${JSON.stringify(await checked())}`);
    await np.front();
    await forget();
    const beforeNoModel = readRequests.length;
    await command("summarize-page", nUrl);
    await waitFor("패널", () => nr.isOpen(), 10000);
    await waitFor("오류 안내", () => nr.q("!!root.querySelector('.error')"), 10000).catch(() => {});
    const noModelText = await nr.q("root.querySelector('.error p')?.textContent ?? null");
    check("고른 모델이 없으면 모델을 고르라고 알리고 요청을 보내지 않는다", /모델을 고르지 않았습니다/.test(noModelText ?? "") && readRequests.length === beforeNoModel, `${noModelText} / 요청 ${readRequests.length - beforeNoModel}건`);
    // 팝업에서 전처럼 모델을 한 번 고르면 번역뿐 아니라 요약도 그 모델로 된다 (분석 모델을 따로 고르지 않아도)
    await pick("fake", "fake-gpt");
    await savedAs("selected", "fake", "fake-gpt");
    const afterFirstPick = await stored();
    check(
      "처음 모델을 한 번 고르면 분석 모델도 그 모델이 된다",
      isChoice(afterFirstPick?.selectedRead, "fake", "fake-gpt") && same(await roles(), { pressed: "translate", translate: "fake-gpt", read: "fake-gpt" }),
      `${JSON.stringify(afterFirstPick?.selectedRead)} ${JSON.stringify(await roles())}`,
    );
    await nr.click(".retry");
    await waitFor("다시 시도 요청", () => readRequests.length > beforeNoModel, 10000).catch(() => {});
    await nr.done();
    check("그 뒤 '다시 시도'를 누르면 고른 모델로 요약한다", readRequests[beforeNoModel]?.body.model === "fake-gpt" && !(await nr.q("!!root.querySelector('.error')")), `${readRequests[beforeNoModel]?.body.model} ${await nr.text()}`);
    await popup2.close().catch(() => {});
    await np.close();
    await selectModel("fake", "fake-gpt"); // 뒤 단계가 기대는 설정으로 되돌린다
  }

  // ===== [13] 실제 모델 =====
  if (REAL) {
    const realUrl = origin + "/article.html?real";
    const real = await openPage(realUrl);
    const rr = reader(real);
    await step(`[13] 실제 모델로 요약·분석 (${REAL.models[0]})`, real);
    await selectModel(REAL.id, REAL.models[0]);
    for (const [name, mode] of [["요약", "summary"], ["분석", "analysis"]]) {
      const started = Date.now();
      await command(mode === "summary" ? "summarize-page" : "analyze-page", realUrl);
      await waitFor("패널", () => rr.isOpen(), 10000);
      await waitFor("답 시작", async () => ((await rr.states()) || []).length === 1, 10000);
      await waitFor(`실제 ${name}`, async () => ((await rr.states()) || [])[0] !== "streaming", 180000);
      const answer = await rr.text();
      const shape = await rr.q("({ h: root.querySelectorAll('.answer h3').length, li: root.querySelectorAll('.answer li').length, error: root.querySelector('.error p')?.textContent ?? null })");
      console.log(`    (${((Date.now() - started) / 1000).toFixed(1)}초, ${answer.length}자, 제목 ${shape.h}개, 항목 ${shape.li}개)`);
      check(`${name}: 한국어로 답한다`, /[가-힣]{2,}/.test(answer) && !shape.error, shape.error ?? answer.slice(0, 200));
      check(`${name}: 제목과 목록으로 정리해 준다`, shape.h >= 2 && shape.li >= 3, JSON.stringify(shape));
      const raw = answer.split("\n").filter((line) => /^#{1,6} /.test(line) || line.includes("**"));
      check(`${name}: Markdown 기호가 날것으로 남지 않는다`, raw.length === 0, raw.join(" / "));
    }
    await real.close();
  } else {
    console.log("\n[13] 실제 모델: config.local.json 이 없어 건너뜁니다.");
  }

  console.log(failures.length ? `\n실패 ${failures.length}건:\n - ${failures.join("\n - ")}` : "\n모든 항목 통과");
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.error(`\n중단: ${err.stack || err.message}`);
  if (current) {
    const state = await current
      .eval(`JSON.stringify({ url: location.href, panel: !!document.querySelector('.dualtr-panel-host'), thread: document.querySelector('.dualtr-panel-host')?.shadowRoot?.querySelector('.thread')?.innerText?.slice(0, 300) ?? null, visibility: document.visibilityState })`)
      .catch((e) => e.message);
    console.error(`상태: ${state} / 읽기 요청 ${readRequests.length}건`);
  }
} finally {
  await browser?.close();
  server.close();
  process.exit(exitCode);
}
