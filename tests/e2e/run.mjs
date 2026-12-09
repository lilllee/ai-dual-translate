// 실제 브라우저에 확장을 올려 화면 동작을 검사한다. 번역은 실제 LLM 서버가 한다:
// config.local.json (저장소에 올라가지 않는 개인 설정) 의 첫 서버·첫 모델을 쓴다.
//   npm run test:e2e                                   (기본: Edge, 창 없이)
//   BROWSER="C:\...\chrome.exe" HEADED=1 npm run test:e2e
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep, waitFor } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

// 번역을 맡길 실제 서버. 확장도 같은 파일을 기본값으로 읽는다 (lib/settings.js).
const LOCAL_CONFIG = join(HERE, "../../config.local.json");
if (!existsSync(LOCAL_CONFIG)) {
  console.error("config.local.json 이 없습니다. config.local.example.json 을 복사해 실제 LLM 서버 주소와 모델을 적어 주세요.");
  process.exit(1);
}
const REAL = JSON.parse(readFileSync(LOCAL_CONFIG, "utf8")).servers[0];
const REAL_HOST = new URL(REAL.baseUrl).host;

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || detail === "" ? "" : `  →  ${detail}`}`);
  if (!ok) failures.push(name);
}

// 같은 서버가 "구독 프록시" 흉내도 낸다: OpenAI 호환 /v1/models, /v1/chat/completions (키: test-key).
const fakeRequests = [];
const JSON_TYPE = { "content-type": "application/json" };
const server = createServer((req, res) => {
  if (req.url === "/v1/models") {
    if (req.headers.authorization !== "Bearer test-key") {
      res.writeHead(401, JSON_TYPE);
      return res.end(JSON.stringify({ error: { message: "invalid api key" } }));
    }
    res.writeHead(200, JSON_TYPE);
    return res.end(JSON.stringify({ object: "list", data: [{ id: "fake-gpt" }, { id: "fake-mini" }] }));
  }
  if (req.url === "/v1/chat/completions") {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw);
      fakeRequests.push({ authorization: req.headers.authorization, body });
      // 링크·강조 표시(<t1>…</t1>)는 번역문에도 돌려준다: 표시가 빠진 번역은 확장이 기억하지 않는다 (lib/cache.js).
      const paragraphs = body.messages.at(-1).content.split("\n\n%%\n\n");
      const reply = paragraphs
        .map((text, i) => {
          const tags = [...text.matchAll(/<t(\d+)>/g)].map((match) => `<t${match[1]}>표시 ${match[1]}</t${match[1]}>`).join(" ");
          return `가짜 번역 (${body.model}) ${i + 1}${tags ? ` ${tags}` : ""}`;
        })
        .join("\n\n%%\n\n");
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`);
    });
    return;
  }
  const name = req.url === "/korean.html" ? "korean.html" : req.url.startsWith("/frame.html") ? "frame.html" : "fixture.html";
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(join(HERE, name)));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

let browser;
let exitCode = 1;
let dumpState = async () => ""; // 중단됐을 때 원인을 볼 수 있게 화면 상태를 출력한다
try {
  browser = await launch({ initialUrl: origin + "/early.html" });
  const { cdp, worker, openPage, initialPage, clickAction, tabIdOf, popupUrl, badge } = browser;
  console.log(`브라우저: ${browser.product}`);

  // service worker 가 보내는 번역 요청을 센다.
  await cdp.send("Network.enable", {}, worker);
  const apiRequests = [];
  const apiInFlight = new Set(); // 아직 답이 오지 않은 번역 요청
  cdp.on((msg) => {
    if (msg.sessionId !== worker) return;
    if (msg.method === "Network.requestWillBeSent" && msg.params.request.url.includes("/chat/completions")) {
      apiRequests.push(msg.params.request);
      apiInFlight.add(msg.params.requestId);
    } else if (msg.method === "Network.loadingFinished" || msg.method === "Network.loadingFailed") {
      apiInFlight.delete(msg.params.requestId);
    }
  });

  const hangul = /[가-힣]/;
  const TRANSLATED = ["headline", "linked", "title", "p1", "hatnote", "li1", "td1", "inner", "clamped", "fixed"];
  const UNTOUCHED = ["nav", "menu-row", "pipe-menu", "byline", "btn", "short", "li-short", "code", "ko", "num", "hidden"];

  // ===== 확장을 올리기 전에 열려 있던 탭 =====
  // 다른 탭을 열기 전에 검사한다: 가려진 탭은 화면을 그리지 않아 번역이 시작되지 않는다.
  console.log("\n[0] 확장을 올리기 전부터 열려 있던 탭에서 켜기");
  const early = initialPage;
  await clickAction(origin + "/early.html");
  await waitFor("늦게 넣은 스크립트로 번역", () =>
    early.eval("/[가-힣]/.test(document.querySelector('#p1 .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? '')"),
  );
  check("새로고침 없이도 번역이 켜진다", true);
  const earlyStyle = await early.eval("getComputedStyle(document.querySelector('#p1 .dualtr-wrapper')).display");
  check("스타일도 함께 들어간다 (번역문이 새 줄)", earlyStyle === "block", earlyStyle);
  await clickAction(origin + "/early.html"); // 끄기
  await early.close();
  // 확장은 번역문을 브라우저가 켜져 있는 동안 기억한다 (lib/cache.js). 같은 글을 쓰는 다음 검사에서
  // 요청 수를 세려면 여기서 받은 번역을 지워야 한다. (끈 뒤에 도착하는 답도 기억되므로 다 올 때까지 기다린다)
  await waitFor("앞 검사의 번역 요청이 끝남", () => apiInFlight.size === 0, 60000);
  await sleep(300);
  await cdp.evaluate(worker, "chrome.storage.session.clear()");
  apiRequests.length = 0;

  // ===== 영어 페이지 =====
  console.log("\n[1] 영어 본문 페이지에서 켜기");
  const p = await openPage(origin + "/fixture.html");
  const wrapperText = (id) =>
    p.eval(`document.querySelector('#${id} .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? null`);
  const wrapperCount = (selector = "") => p.eval(`document.querySelectorAll('${selector} .dualtr-wrapper').length`);
  const translated = async (id) => hangul.test((await wrapperText(id)) || "");
  const addParagraph = (id, text, where) =>
    p.eval(`(() => {
      const el = document.createElement('p');
      el.id = ${JSON.stringify(id)};
      el.textContent = ${JSON.stringify(text)};
      ${where === "bottom" ? "document.body.append(el)" : "document.querySelector('#article').prepend(el)"};
    })()`);
  const toggle = () => clickAction(origin + "/fixture.html");
  const waitOff = () => waitFor("끄기", async () => (await wrapperCount()) === 0, 5000);

  dumpState = async () => {
    const page = await p.eval(`JSON.stringify({
      states: [...document.querySelectorAll('[data-dualtr-state]')].map(e => e.id + ':' + e.getAttribute('data-dualtr-state')),
      toast: document.querySelector('.dualtr-toast')?.textContent ?? null,
      scrollY: Math.round(scrollY),
      visibility: document.visibilityState,
      visibilityLog: window.__visLog,
      focused: document.hasFocus(),
    })`);
    // 탭이 가려졌다면 무엇이 앞에 나왔는지 알 수 있게, 열려 있는 대상도 함께 남긴다.
    const targets = (await cdp.send("Target.getTargets")).targetInfos
      .filter((t) => t.type === "page" || t.type === "other")
      .map((t) => `${t.type}:${t.url.slice(0, 60)}`);
    return `${page} / 번역 요청 누적 ${apiRequests.length}건, 배지 ${JSON.stringify(await badge(tabId))} / 열린 대상 ${JSON.stringify(targets)}`;
  };
  await p.eval(`(() => {
    const t0 = Date.now();
    window.__visLog = [document.visibilityState + '@0'];
    document.addEventListener('visibilitychange', () => window.__visLog.push(document.visibilityState + '@' + (Date.now() - t0)));
  })()`);

  const step = async (title) => {
    console.log(`\n${title}`);
    await p.front();
  };

  const before = await p.eval("document.body.innerHTML");
  check("켜기 전에는 번역문이 없다", (await wrapperCount()) === 0);

  const tabId = await toggle();
  await waitFor("본문 번역 완료", async () => (await Promise.all(TRANSLATED.map(translated))).every(Boolean));
  for (const id of TRANSLATED) {
    check(`#${id} 아래에 한국어 번역문이 붙는다`, await translated(id), String(await wrapperText(id)));
  }
  console.log(`      예) #title → ${await wrapperText("title")}`);
  console.log(`      예) #p1 → ${await wrapperText("p1")}`);

  const layout = await p.eval(`(() => {
    const block = document.querySelector('#p1');
    const w = block.querySelector('.dualtr-wrapper');
    const range = document.createRange();
    range.selectNodeContents(block.firstChild);
    return {
      isLastChild: block.lastElementChild === w,
      below: w.getBoundingClientRect().top >= range.getBoundingClientRect().bottom - 1,
      attrs: w.classList.contains('notranslate') && w.getAttribute('translate') === 'no' && w.lang === 'ko',
      linkKept: !!block.querySelector('a[href]') && block.firstChild.nodeValue.startsWith('The service worker'),
    };
  })()`);
  check("번역문은 원문 블록 안쪽 맨 끝에 있다", layout.isLastChild);
  check("번역문은 원문보다 아래 줄에 그려진다", layout.below);
  check("번역문에 notranslate / translate=no / lang=ko 가 붙는다", layout.attrs);
  check("원문과 원문 안의 링크는 그대로다", layout.linkKept);

  const linked = await p.eval(`(() => {
    const a = document.querySelector('#linked > a');
    const w = a.querySelector(':scope > .dualtr-wrapper');
    return { inside: !!w, color: w && getComputedStyle(w).color };
  })()`);
  check("전체가 링크 하나인 블록은 번역문도 링크 안에 넣어 같은 모양으로 보인다", linked.inside && linked.color === "rgb(200, 0, 0)", JSON.stringify(linked));

  const headline = await p.eval(`(() => {
    const block = document.querySelector('#headline');
    return {
      wrapper: getComputedStyle(block.querySelector('.dualtr-wrapper')).color,
      mainText: getComputedStyle(block.querySelector('a')).color,
      block: getComputedStyle(block).color,
    };
  })()`);
  check(
    "번역문 색은 블록에서 글자가 가장 많은 부분(제목 링크)의 색을 따른다",
    headline.wrapper === headline.mainText && headline.mainText !== headline.block,
    JSON.stringify(headline),
  );

  // --- 번역문 안의 링크·굵은 글씨 ---
  const rich = await p.eval(`(() => {
    const q = (selector) => [...document.querySelectorAll(selector)];
    return {
      p1Links: q('#p1 .dualtr-wrapper a[href]').map((a) => a.textContent),
      hatnoteLinks: q('#hatnote .dualtr-wrapper a[href]').length,
      strong: q('#li1 .dualtr-wrapper strong').map((s) => s.textContent),
      linkInsideLink: q('#linked .dualtr-wrapper a').length,
      leaked: q('.dualtr-wrapper').filter((w) => w.textContent.includes('<t') || w.textContent.includes('</t')).map((w) => w.textContent),
    };
  })()`);
  check("번역문 안에도 원문의 링크가 살아 있다", rich.p1Links.length === 1 && hangul.test(rich.p1Links[0]), JSON.stringify(rich.p1Links));
  check("링크가 둘인 문장은 번역문에도 링크가 둘이다", rich.hatnoteLinks === 2, String(rich.hatnoteLinks));
  check("굵은 글씨도 번역문에 살아 있다", rich.strong.length === 1 && hangul.test(rich.strong[0]), JSON.stringify(rich.strong));
  check("전체가 링크인 블록은 링크 안에 링크를 또 만들지 않는다", rich.linkInsideLink === 0, String(rich.linkInsideLink));
  check("번호 표시가 화면에 새어 나오지 않는다", rich.leaked.length === 0, JSON.stringify(rich.leaked));

  // 번역문 전체가 상자 안에서 실제로 보이는가 (잘리지 않았는가)
  const fullyVisible = (id) =>
    p.eval(`(() => {
      const box = document.querySelector('#${id}').getBoundingClientRect();
      const w = document.querySelector('#${id} .dualtr-wrapper').getBoundingClientRect();
      return { ok: w.height > 5 && w.bottom <= box.bottom + 1, wrapperHeight: Math.round(w.height), wrapperBottom: Math.round(w.bottom), boxBottom: Math.round(box.bottom) };
    })()`);
  const clamped = await fullyVisible("clamped");
  check("줄 수 제한이 걸린 카드 제목에서도 번역문이 잘리지 않는다", clamped.ok, JSON.stringify(clamped));
  const fixed = await fullyVisible("fixed");
  check("고정 높이 상자에서도 번역문이 잘리지 않는다", fixed.ok, JSON.stringify(fixed));

  const hatnote = await p.eval(`(() => {
    const block = document.querySelector('#hatnote');
    return {
      wrapper: getComputedStyle(block.querySelector('.dualtr-wrapper')).color,
      body: getComputedStyle(block).color,
      link: getComputedStyle(block.querySelector('a')).color,
    };
  })()`);
  check(
    "링크가 섞인 문장의 번역문은 링크 색이 아니라 본문 색이다",
    hatnote.wrapper === hatnote.body && hatnote.body !== hatnote.link,
    JSON.stringify(hatnote),
  );

  for (const id of UNTOUCHED) {
    check(`#${id} 는 건드리지 않는다`, (await wrapperCount(`#${id}`)) === 0);
  }
  check(
    "글자와 블록이 섞인 컨테이너에는 직접 붙이지 않는다",
    (await p.eval("document.querySelectorAll('#mixed > .dualtr-wrapper').length")) === 0,
  );
  check("화면 밖 먼 문단은 아직 번역하지 않는다", (await wrapperCount("#far")) === 0);
  check("배지가 ON 이다", (await badge(tabId)) === "ON", await badge(tabId));

  // --- 프레임 / Shadow DOM 안쪽 ---
  // where: 프레임 문서나 shadow root 를 가리키는 식. 그 안에서 번역문 상태를 읽는다.
  const inside = (where, selector) =>
    p.eval(`(() => {
      const root = ${where};
      const w = root?.querySelector('${selector} .dualtr-wrapper:not(.dualtr-loading)');
      return {
        text: w?.textContent ?? null,
        display: w ? getComputedStyle(w).display : null,
        marked: root ? root.querySelectorAll('[data-dualtr-state], .dualtr-wrapper').length : -1,
      };
    })()`);
  const FRAME = "document.querySelector('#frame').contentDocument";
  const AD = "document.querySelector('#ad').contentDocument";
  const SHADOW = "document.querySelector('#shadow-host').shadowRoot";
  const CLOSED = "window.__closedRoot";
  await waitFor("프레임·shadow 번역", async () =>
    (await Promise.all([inside(FRAME, "#frame-p"), inside(SHADOW, "#shadow-p"), inside(CLOSED, "#closed-p")])).every((r) => hangul.test(r.text || "")),
    20000,
  ).catch(() => {});
  const frameP = await inside(FRAME, "#frame-p");
  check("프레임 안 본문도 번역된다", hangul.test(frameP.text || ""), JSON.stringify(frameP));
  check("프레임 안 짧은 글씨는 그대로다", (await inside(FRAME, "#frame-short")).text === null);
  const adFrame = await inside(AD, "#frame-p");
  check("광고 크기의 작은 프레임은 건드리지 않는다", adFrame.marked === 0, JSON.stringify(adFrame));
  const shadowP = await inside(SHADOW, "#shadow-p");
  check("Shadow DOM 안 본문도 번역된다", hangul.test(shadowP.text || ""), JSON.stringify(shadowP));
  check("Shadow DOM 안에서도 번역문이 새 줄로 보인다 (스타일 적용)", shadowP.display === "block", JSON.stringify(shadowP));
  check("Shadow DOM 안 메뉴는 그대로다", (await inside(SHADOW, "#shadow-nav")).text === null);
  const closedP = await inside(CLOSED, "#closed-p");
  check("닫힌 Shadow DOM 안 본문도 번역된다", hangul.test(closedP.text || ""), JSON.stringify(closedP));
  check(
    "숨긴 문단·한국어 문단은 서버로 보내지 않는다",
    !apiRequests.some((r) => /must never be sent|이미 한국어로/.test(r.postData || "")),
  );
  console.log(`      번역 요청 ${apiRequests.length}건 (블록 ${TRANSLATED.length}개)`);
  // 본문 문서(shadow 안 2개 포함)는 4개씩 묶고, 프레임은 따로 1건.
  const expectedRequests = Math.ceil((TRANSLATED.length + 2) / 4) + 1;
  check(
    `본문 블록 ${TRANSLATED.length + 2}개는 4개 묶음 단위로, 프레임은 따로 보낸다 (요청 ${expectedRequests}건)`,
    apiRequests.length === expectedRequests,
    String(apiRequests.length),
  );

  await step("[2] 스크롤");
  await p.eval("document.querySelector('#far').scrollIntoView()");
  await waitFor("스크롤 후 번역", () => translated("far"));
  check("스크롤해서 보이게 된 문단이 번역된다", true);

  await step("[3] 중복 방지");
  await p.eval("window.scrollTo(0, 0)");
  await sleep(1500);
  const perBlock = await p.eval(
    `[...document.querySelectorAll('[data-dualtr-state=done]')].map(b => b.querySelectorAll('.dualtr-wrapper').length)`,
  );
  check("블록마다 번역문은 정확히 하나다", perBlock.length === TRANSLATED.length + 1 && perBlock.every((n) => n === 1), JSON.stringify(perBlock));
  check("번역문을 다시 번역하지 않는다", (await wrapperCount(".dualtr-wrapper")) === 0);

  await step("[4] 끄기 / 다시 켜기");
  await toggle();
  await waitOff();
  check("끄면 페이지가 처음과 똑같다", (await p.eval("document.body.innerHTML")) === before);
  check("끄면 배지가 사라진다", (await badge(tabId)) === "", await badge(tabId));
  const leftovers = [await inside(FRAME, "#frame-p"), await inside(SHADOW, "#shadow-p"), await inside(CLOSED, "#closed-p")];
  check("끄면 프레임·Shadow DOM 안에도 흔적이 없다", leftovers.every((r) => r.marked === 0), JSON.stringify(leftovers.map((r) => r.marked)));

  const requestsBeforeReOn = apiRequests.length;
  await toggle();
  await waitFor("다시 켜기", () => translated("p1"));
  await sleep(800);
  check("다시 켜면 번역문이 하나씩 다시 붙는다", (await wrapperCount("#p1")) === 1);
  check(
    "이미 번역한 글은 서버에 다시 보내지 않는다",
    apiRequests.length === requestsBeforeReOn,
    String(apiRequests.length - requestsBeforeReOn),
  );

  await step("[5] 나중에 추가되는 본문");
  await addParagraph("dyn", "Content that arrives later is picked up while translation stays on.");
  await waitFor("동적 문단 번역", () => translated("dyn"));
  check("켜져 있는 동안 추가된 문단이 번역된다", true);

  await p.eval(`(() => {
    const frame = document.createElement('iframe');
    frame.id = 'late-frame';
    frame.width = 600;
    frame.height = 260;
    frame.src = '/frame.html?late';
    document.querySelector('#article').prepend(frame);
  })()`);
  await waitFor("늦게 추가된 프레임 번역", async () =>
    hangul.test((await inside("document.querySelector('#late-frame').contentDocument", "#frame-p")).text || ""),
    20000,
  ).catch(() => {});
  const lateFrame = await inside("document.querySelector('#late-frame').contentDocument", "#frame-p");
  check("켜져 있는 동안 추가된 프레임도 번역된다", hangul.test(lateFrame.text || ""), JSON.stringify(lateFrame));

  await step("[6] 페이지가 번역문을 지웠을 때");
  await p.eval("document.querySelector('#li1 .dualtr-wrapper').remove()");
  await waitFor("번역문 복구", () => translated("li1"), 10000);
  check("사라진 번역문을 다시 붙인다 (하나만)", (await wrapperCount("#li1")) === 1);

  await step("[7] 번역 서버에 닿지 않을 때");
  await toggle();
  await waitOff();
  await cdp.send("Network.setBlockedURLs", { urls: ["*chat/completions*"] }, worker);
  await addParagraph("fresh", "A brand new sentence that has never been translated on this page before.");
  await addParagraph("held", "Another sentence nobody has asked the model about, placed at the very bottom.", "bottom");
  await toggle(); // 새 문단은 캐시에 없어 요청이 나간다
  const toast = await waitFor("오류 안내", () => p.eval("document.querySelector('.dualtr-toast')?.textContent ?? null"), 20000);
  check("오류 안내가 뜬다", /연결할 수 없습니다/.test(toast), toast);
  check("안내에 서버 주소가 보인다", toast.includes(REAL_HOST), toast);
  check("'번역 중' 표시가 남지 않는다", (await p.eval("document.querySelectorAll('.dualtr-loading').length")) === 0);
  check("이미 붙은 번역문은 유지된다", await translated("p1"));
  check("배지가 ! 로 바뀐다", (await badge(tabId)) === "!", await badge(tabId));

  const requestsWhilePaused = apiRequests.length;
  await p.eval("document.querySelector('#held').scrollIntoView()");
  await sleep(1500);
  check(
    "멈춘 동안에는 새로 보이는 문단도 요청하지 않는다",
    apiRequests.length === requestsWhilePaused,
    String(apiRequests.length - requestsWhilePaused),
  );
  check("멈춘 동안 '번역 중' 표시를 띄우지 않는다", (await wrapperCount("#held")) === 0);

  await cdp.send("Network.setBlockedURLs", { urls: [] }, worker);
  await p.front();
  await p.eval("document.querySelector('.dualtr-toast button.dualtr-retry').click()");
  await waitFor("다시 시도 후 번역 (보이는 문단)", () => translated("held"));
  check("'다시 시도'를 누르면 보류됐던 문단이 번역된다", true);
  check("안내가 사라지고 배지가 ON 으로 돌아온다", (await p.eval("!document.querySelector('.dualtr-toast')")) && (await badge(tabId)) === "ON");
  await p.front();
  await p.eval("window.scrollTo(0, 0)");
  await waitFor("다시 시도 후 번역 (위쪽 문단)", () => translated("fresh"));
  check("실패했던 문단도 다시 보이면 번역된다", true);

  // ===== 한국어 페이지 =====
  console.log("\n[8] 한국어 페이지에서 켜기");
  const ko = await openPage(origin + "/korean.html");
  const requestsBeforeKo = apiRequests.length;
  const koTab = await clickAction(origin + "/korean.html");
  await waitFor("켜짐", async () => (await badge(koTab)) === "ON", 5000);
  await sleep(2000);
  check(
    "한국어 페이지에서는 번역 요청이 나가지 않는다",
    apiRequests.length === requestsBeforeKo,
    String(apiRequests.length - requestsBeforeKo),
  );
  check("번역문도 붙지 않는다", (await ko.eval("document.querySelectorAll('.dualtr-wrapper').length")) === 0);

  // ===== 번역 모델 고르기 (팝업) =====
  console.log("\n[9] 팝업에서 번역 모델 고르기");
  // 아무도 듣지 않는 주소: 잠깐 열었다 닫은 포트
  const deadOrigin = await new Promise((ok) => {
    const temp = createServer().listen(0, "127.0.0.1", () => {
      const { port } = temp.address();
      temp.close(() => ok(`http://127.0.0.1:${port}`));
    });
  });
  const settings = {
    servers: [
      REAL,
      { id: "fake", name: "가짜 프록시", baseUrl: origin + "/v1", apiKey: "test-key", body: {}, models: [] },
      { id: "dead", name: "꺼진 서버", baseUrl: deadOrigin + "/v1", apiKey: "", body: {}, models: ["ghost-model"] },
    ],
    selected: { serverId: REAL.id, model: REAL.models[0] },
  };
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);

  const m = await openPage(origin + "/model.html");
  const mTab = await tabIdOf(origin + "/model.html");
  const popup = await openPage(popupUrl(mTab));
  const radios = () =>
    popup.eval(
      `[...document.querySelectorAll('input[name=model]')].map((r) => r.dataset.server + '/' + r.value + (r.checked ? '*' : ''))`,
    );
  const serverStatus = (id) => popup.eval(`document.querySelector('[data-server=${id}] .status')?.textContent ?? null`);
  const pick = (model) => popup.eval(`document.querySelector('input[name=model][value="${model}"]').click()`);
  const selectedModel = () =>
    cdp.evaluate(worker, `chrome.storage.local.get('settings').then((s) => s.settings.selected.serverId + '/' + s.settings.selected.model)`);
  const toggleText = () => popup.eval("document.querySelector('#toggle').textContent");
  const mWrapper = (id) => m.eval(`document.querySelector('#${id} .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? null`);

  await waitFor("팝업 모델 목록", async () => (await radios()).includes("fake/fake-mini"), 15000).catch(() => {});
  await waitFor("꺼진 서버 표시", async () => (await serverStatus("dead")) === "연결 안 됨", 15000).catch(() => {});
  const listed = await radios();
  check("팝업에 서버가 알려 준 모델이 보인다", listed.includes("fake/fake-gpt") && listed.includes("fake/fake-mini"), JSON.stringify(listed));
  check("지금 쓰는 모델이 선택돼 있다", listed.includes(`${REAL.id}/${REAL.models[0]}*`), JSON.stringify(listed));
  check("연결된 서버는 '연결됨'으로 보인다", (await serverStatus("fake")) === "연결됨", await serverStatus("fake"));
  check(
    "닿지 않는 서버는 '연결 안 됨'이고, 적어 둔 모델은 그대로 고를 수 있다",
    (await serverStatus("dead")) === "연결 안 됨" && listed.includes("dead/ghost-model"),
    `${await serverStatus("dead")} ${JSON.stringify(listed)}`,
  );
  check("팝업 단추는 '켜기'로 시작한다", /켜기/.test(await toggleText()), await toggleText());
  // 단축키는 브라우저마다, 사용자가 바꾼 대로 다르다: 적어 둔 값이 아니라 브라우저가 알려 주는 값과 견준다.
  const shownKeys = await popup.eval(
    `JSON.stringify(['toggle', 'summary', 'analysis', 'insight'].map((id) => document.querySelector('#' + id).dataset.shortcut ?? ''))`,
  );
  const assignedKeys = await cdp.evaluate(
    worker,
    `chrome.commands.getAll().then((all) => JSON.stringify(['toggle-translation', 'summarize-page', 'analyze-page', 'insight-page'].map((name) => all.find((c) => c.name === name)?.shortcut ?? '')))`,
  );
  check("줄 끝에 지금 정해진 단축키가 보인다", shownKeys === assignedKeys && /Alt|⌥/.test(shownKeys), `${shownKeys} / ${assignedKeys}`);

  await pick("fake-gpt");
  await waitFor("모델 선택 저장", async () => (await selectedModel()) === "fake/fake-gpt", 5000).catch(() => {});
  check("고른 모델이 저장된다", (await selectedModel()) === "fake/fake-gpt", await selectedModel());

  fakeRequests.length = 0;
  await popup.eval("document.querySelector('#toggle').click()");
  await m.front();
  await waitFor("고른 모델로 번역", async () => /가짜 번역/.test((await mWrapper("p1")) || ""), 20000).catch(() => {});
  check("팝업의 단추로 번역이 켜진다", /가짜 번역 \(fake-gpt\)/.test((await mWrapper("p1")) || ""), await mWrapper("p1"));
  check("팝업 단추가 '끄기'로 바뀌고 배지가 ON 이다", /끄기/.test(await toggleText()) && (await badge(mTab)) === "ON", `${await toggleText()} / ${await badge(mTab)}`);
  const sent = fakeRequests[0];
  check("요청이 고른 서버로, 고른 모델 이름으로 간다", sent?.body.model === "fake-gpt", JSON.stringify(sent?.body.model));
  check("그 서버의 API 키를 보낸다", sent?.authorization === "Bearer test-key", String(sent?.authorization));
  check(
    "vLLM 전용 값은 다른 서버에 보내지 않는다",
    !!sent && !("chat_template_kwargs" in sent.body) && !("temperature" in sent.body) && !("max_tokens" in sent.body),
    JSON.stringify(Object.keys(sent?.body ?? {})),
  );

  // 닿지 않는 서버(밖에서 고른 내부망 서버 등)를 고르면 멈추고, 다른 모델을 고르면 이어서 번역한다.
  await pick("ghost-model");
  await waitFor("모델 선택 저장", async () => (await selectedModel()) === "dead/ghost-model", 5000).catch(() => {});
  await m.eval(`(() => {
    const el = document.createElement('p');
    el.id = 'after-switch';
    el.textContent = 'A sentence added after the reader switched to a server that is turned off.';
    document.querySelector('#article').prepend(el);
  })()`);
  const mToast = await waitFor("닿지 않는 서버 안내", () => m.eval("document.querySelector('.dualtr-toast')?.textContent ?? null"), 20000).catch(() => null);
  check("닿지 않는 서버를 고르면 안내에 그 주소가 보인다", !!mToast && mToast.includes(deadOrigin), String(mToast));
  check("배지가 ! 로 바뀐다 (모델 선택)", (await badge(mTab)) === "!", await badge(mTab));

  await pick("fake-mini");
  await m.front();
  await waitFor("모델을 바꾼 뒤 이어서 번역", async () => /가짜 번역/.test((await mWrapper("after-switch")) || ""), 20000).catch(() => {});
  check(
    "멈춰 있던 탭에서 다른 모델을 고르면 그 모델로 이어서 번역한다",
    /가짜 번역 \(fake-mini\)/.test((await mWrapper("after-switch")) || ""),
    await mWrapper("after-switch"),
  );
  check(
    "안내가 사라지고 배지가 ON 으로 돌아온다 (모델 선택)",
    (await m.eval("!document.querySelector('.dualtr-toast')")) && (await badge(mTab)) === "ON",
  );

  // ===== 번역 기억, 제목 문맥 =====
  console.log("\n[10] 새로고침해도 번역을 다시 요청하지 않는다");
  check(
    "번역 요청에 페이지 제목이 문맥으로 실린다",
    !!sent && sent.body.messages[0].content.includes("Dual Translate e2e fixture") && !sent.body.messages.at(-1).content.includes("Dual Translate e2e fixture"),
    String(sent?.body.messages[0].content.slice(-160)),
  );
  const memory = await openPage(origin + "/memory.html");
  const memoryTab = await tabIdOf(origin + "/memory.html");
  const memoryText = (id) => memory.eval(`document.querySelector('#${id} .dualtr-wrapper:not(.dualtr-loading)')?.textContent ?? null`);
  const memoryDone = () => memory.eval("document.querySelectorAll('[data-dualtr-state=done]').length");
  const memorySettled = () =>
    memory.eval("document.querySelectorAll('[data-dualtr-state=done]').length > 0 && !document.querySelector('[data-dualtr-state=loading]')");
  await cdp.evaluate(worker, "chrome.storage.session.clear()"); // 앞 검사에서 같은 글을 번역해 뒀다 → 빈 기억에서 시작
  fakeRequests.length = 0;
  await clickAction(origin + "/memory.html");
  await waitFor("처음 번역", memorySettled, 20000).catch(() => {});
  const firstRequests = fakeRequests.length;
  const firstDone = await memoryDone();
  const firstText = await memoryText("p1");
  check("처음 켜면 번역을 요청한다", firstRequests > 0 && /가짜 번역/.test(firstText || ""), `${firstRequests}건, ${firstText}`);

  await memory.eval("location.reload()");
  await waitFor("새로고침", () => memory.eval("document.readyState === 'complete' && !document.querySelector('.dualtr-wrapper')"), 10000);
  await sleep(500); // content script 가 다시 들어갈 시간
  await clickAction(origin + "/memory.html");
  await waitFor("기억한 번역으로 채움", async () => (await memoryDone()) >= firstDone, 20000).catch(() => {});
  check(
    "새로고침한 뒤 다시 켜면 요청 없이 같은 번역이 붙는다",
    fakeRequests.length === firstRequests && (await memoryDone()) === firstDone && (await memoryText("p1")) === firstText,
    `요청 +${fakeRequests.length - firstRequests}, 블록 ${await memoryDone()}/${firstDone}, ${await memoryText("p1")}`,
  );

  // 번역이 마음에 들지 않을 때: 팝업의 "다시 번역"은 기억을 버리고 새로 받는다.
  const memoryPopup = await openPage(popupUrl(memoryTab));
  const redoShown = await memoryPopup.eval("(() => { const b = document.querySelector('#redo'); return !!b && !b.hidden; })()");
  check("번역이 켜진 탭의 팝업에 '다시 번역'이 보인다", redoShown === true);
  // 묶음이 나뉘는 방식은 그때그때 다를 수 있어, 요청 수가 아니라 보낸 문단 수로 견준다.
  const paragraphsIn = (requests) => requests.reduce((sum, r) => sum + r.body.messages.at(-1).content.split("\n\n%%\n\n").length, 0);
  const firstParagraphs = paragraphsIn(fakeRequests);
  const beforeRedo = fakeRequests.length;
  await memoryPopup.eval("document.querySelector('#redo')?.click()");
  await memory.front();
  await waitFor(
    "다시 번역",
    async () => paragraphsIn(fakeRequests.slice(beforeRedo)) >= firstParagraphs && (await memorySettled()),
    20000,
  ).catch(() => {});
  check(
    "'다시 번역'을 누르면 기억을 쓰지 않고 처음처럼 모든 문단을 새로 요청한다",
    paragraphsIn(fakeRequests.slice(beforeRedo)) === firstParagraphs && (await memoryDone()) === firstDone,
    `문단 ${firstParagraphs} → ${paragraphsIn(fakeRequests.slice(beforeRedo))}, 블록 ${await memoryDone()}/${firstDone}`,
  );
  const offPopup = await openPage(popupUrl(await tabIdOf(origin + "/korean.html")));
  await clickAction(origin + "/korean.html"); // 끄기
  await sleep(300);
  await offPopup.eval("location.reload()");
  await waitFor("팝업 다시 뜸", () => offPopup.eval("document.readyState === 'complete' && !document.querySelector('#toggle').disabled"), 5000).catch(() => {});
  check("번역이 꺼진 탭의 팝업에는 '다시 번역'이 없다", (await offPopup.eval("document.querySelector('#redo')?.hidden")) === true);

  // ===== 이미 번역할 언어인 문단 (영어로 번역할 때) =====
  console.log("\n[11] 영어로 번역할 때: 이미 영어인 문단은 보내지 않는다");
  await cdp.evaluate(
    worker,
    `chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, targetLanguage: 'en' } }))`,
  );
  const en = await openPage(origin + "/english.html");
  fakeRequests.length = 0;
  await clickAction(origin + "/english.html");
  await waitFor("한국어 문단 번역", () => en.eval("!!document.querySelector('#ko .dualtr-wrapper:not(.dualtr-loading)')"), 20000).catch(() => {});
  await sleep(1500); // 다른 문단의 요청이 나갈 시간
  const sentTexts = fakeRequests.map((r) => r.body.messages.at(-1).content).join("\n");
  check("다른 언어(한국어) 문단은 번역한다", /이미 한국어로/.test(sentTexts) && /가짜 번역/.test((await en.eval("document.querySelector('#ko .dualtr-wrapper')?.textContent")) || ""));
  check(
    "이미 영어인 본문 문단은 요청에 없다",
    !/The service worker is the extension's/.test(sentTexts),
    sentTexts.slice(0, 300),
  );
  check(
    "영어 문단은 건너뛴 것으로 표시된다",
    (await en.eval("document.querySelector('#p1').getAttribute('data-dualtr-state')")) === "skipped",
    String(await en.eval("document.querySelector('#p1').getAttribute('data-dualtr-state')")),
  );

  console.log(failures.length ? `\n실패 ${failures.length}건:\n - ${failures.join("\n - ")}` : "\n모든 항목 통과");
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.error(`\n중단: ${err.message}`);
  console.error(`상태: ${await dumpState().catch((e) => e.message)}`);
} finally {
  await browser?.close();
  server.close();
  process.exit(exitCode);
}
