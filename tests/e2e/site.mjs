// 이 사이트는 항상 번역, 이 문단만 번역, 용어집을 실제 브라우저에서 검사한다.
// 사이트 둘은 같은 서버의 두 이름(127.0.0.1, localhost)이다. 모델은 가짜라서 config.local.json 이 없어도 돈다.
//   npm run test:e2e:site
import { createServer } from "node:http";
import { launch, sleep, waitFor } from "./harness.mjs";

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || detail === "" ? "" : `  →  ${detail}`}`);
  if (!ok) failures.push(name);
}

const page = (name) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${name}</title></head><body><main><article>
<h1 id="title">A short story about page ${name}</h1>
<p id="first">The first paragraph of page ${name} explains why a browser keeps some of its pages asleep.</p>
<p id="second">The second paragraph of page ${name} follows <a href="/more">a link to the details</a> and stops there.</p>
</article></main></body></html>`;

// 문단 하나만 번역할 때 쓰는 글
const PARTS = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Parts</title><style>#box { padding: 40px }</style></head><body>
<div id="box"><p id="plain">Only this paragraph should be translated when it is picked.</p>
<p id="rich">Another one with <a id="link" href="/more">a link inside</a> and <code>some code</code>.</p>
<ul><li id="item">A list item that holds its own text.</li></ul></div>
<pre id="code">const answer = 42;</pre><textarea id="field">Something being written</textarea><div id="host"></div>
<iframe id="frame" src="/page-inner" width="600" height="300"></iframe>
<script>document.querySelector("#host").attachShadow({ mode: "open" }).innerHTML = "<p id='deep'>A paragraph that lives inside a shadow root.</p>";</script></body></html>`;

let hold = null; // 답을 붙들어 둘 때: 풀리면 답한다
let broken = false; // 모델 서버가 오류를 낼 때
const systems = []; // 그때마다 함께 온 지시
const asked = []; // 번역해 달라고 온 문단
const server = createServer((req, res) => {
  const name = req.url.match(/^\/page-(\w+)/)?.[1];
  if (name) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(page(name));
  }
  if (req.url === "/parts") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(PARTS);
  }
  if (req.url !== "/v1/chat/completions") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end('{"data":[{"id":"fake"}]}');
  }
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", async () => {
    await hold;
    if (broken) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end('{"error":{"message":"broken on purpose"}}');
    }
    systems.push(JSON.parse(raw).messages[0].content);
    const texts = JSON.parse(raw).messages.at(-1).content.replace(/^.*?:\n\n/, "").split("\n\n%%\n\n");
    asked.push(...texts);
    const content = texts.map((_, i) => `가짜 번역 ${i + 1}`).join("\n\n%%\n\n");
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const here = `http://127.0.0.1:${port}`;
const there = `http://localhost:${port}`;

let browser;
try {
  browser = await launch({ lang: "ko" });
  const { cdp, worker, badge } = browser;
  console.log(browser.product);
  const settings = { servers: [{ id: "test", name: "Test", baseUrl: here + "/v1", models: ["fake"] }], selected: { serverId: "test", model: "fake" }, targetLanguage: "ko" };
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);
  const sites = () => cdp.evaluate(worker, "chrome.storage.local.get('settings').then(({ settings }) => (settings.autoSites ?? []).join())");
  const translated = (tab, count) =>
    waitFor("번역", () => tab.eval(`[...document.querySelectorAll('.dualtr-wrapper')].filter((node) => node.textContent.includes('가짜 번역')).length === ${count}`), 8000).then(() => true, () => false);
  const untouched = async (tab) => {
    await sleep(1500);
    return tab.eval("!document.querySelector('.dualtr-wrapper, [data-dualtr-state]')");
  };
  const go = async (tab, url) => {
    await tab.eval(`location.href = ${JSON.stringify(url)}; 1`);
    await waitFor("옮겨 감", () => tab.eval(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`).catch(() => false));
  };

  const one = await browser.openPage(here + "/page-one");
  await one.front();
  const tabId = await browser.tabIdOf(here + "/page-one");
  check("고르기 전에는 저절로 번역하지 않는다", (await untouched(one)) && asked.length === 0, String(asked.length));

  const openPopup = async () => {
    const popup = await browser.openPage(browser.popupUrl(tabId));
    await waitFor("팝업", () => popup.eval("!!document.querySelector('.server') && !document.querySelector('#always').hidden"));
    return popup;
  };
  const popup = await openPopup();
  check("팝업에 이 사이트의 이름이 보인다", (await popup.eval("document.querySelector('#always').textContent.trim()")) === "127.0.0.1 항상 번역", await popup.eval("document.querySelector('#always').textContent"));
  check("처음에는 꺼져 있다", (await popup.eval("document.querySelector('#always input').checked")) === false);
  await popup.eval("document.querySelector('#always input').click()");
  await waitFor("저장", async () => (await sites()) === "127.0.0.1", 5000).catch(() => {});
  check("고르면 그 사이트가 저장된다", (await sites()) === "127.0.0.1", await sites());
  await waitFor("단추", () => popup.eval("document.querySelector('#toggle').textContent === '이 탭 번역 끄기'"), 5000).catch(() => {});
  check("지금 탭도 바로 켜지고 단추가 따라 바뀐다", (await popup.eval("document.querySelector('#toggle').textContent")) === "이 탭 번역 끄기");
  await popup.close();
  await one.front();
  check("지금 글이 번역된다", await translated(one, 3));

  await go(one, here + "/page-two");
  check("같은 사이트의 다음 글은 열자마자 번역된다", (await translated(one, 3)) && asked.some((text) => text.includes("page two")));
  check("아이콘에 켜짐이 표시된다", (await badge(tabId)) === "ON", await badge(tabId));

  const before = asked.length;
  await go(one, there + "/page-three");
  check("고르지 않은 사이트는 그대로 둔다", (await untouched(one)) && asked.length === before && (await badge(tabId)) === "", String(asked.length - before));

  // 이 탭에서 끄면 그 사이트에 있는 동안 켜지 않는다
  await go(one, here + "/page-four");
  check("고른 사이트로 돌아오면 다시 켜진다", await translated(one, 3));
  await browser.clickAction(here + "/page-four");
  await waitFor("끔", () => one.eval("!document.querySelector('.dualtr-wrapper')"), 5000).catch(() => {});
  await go(one, here + "/page-five");
  check("이 탭에서 껐으면 다음 글에서도 켜지 않는다", (await untouched(one)) && !asked.some((text) => text.includes("page five")));
  const other = await browser.openPage(here + "/page-six");
  await other.front();
  check("다른 탭에서는 켜진다", await translated(other, 3));
  await other.close();
  await one.front();
  await go(one, there + "/page-seven");
  await go(one, here + "/page-eight");
  check("다른 사이트에 다녀오면 다시 켜진다", await translated(one, 3));

  // 설정 화면
  const options = await browser.openPage(browser.extensionUrl("options/options.html"));
  await waitFor("설정 화면", () => options.eval("!!document.querySelector('.server')"));
  check("설정 화면에 목록이 보인다", (await options.eval("document.querySelector('#auto-sites').value")) === "127.0.0.1");
  await one.front();
  const again = await openPopup();
  check("다시 열면 골라져 있다", (await again.eval("document.querySelector('#always input').checked")) === true);
  await again.eval("document.querySelector('#always input').click()");
  await waitFor("뺌", async () => (await sites()) === "", 5000).catch(() => {});
  check("빼면 목록에서 사라지고, 지금 번역은 그대로다", (await sites()) === "" && (await translated(one, 3)), await sites());
  const followed = await waitFor("설정 화면", () => options.eval("document.querySelector('#auto-sites').value === ''"), 5000).catch(() => false);
  check("열어 둔 설정 화면도 따라 바뀐다", followed === true);
  await options.eval(`(() => { document.querySelector('#auto-sites').value = '${there}/page-one\\n\\nen.wikipedia.org'; document.querySelector('#save').click(); })()`);
  await waitFor("저장", async () => (await sites()) !== "", 5000).catch(() => {});
  check("설정에서 주소를 붙여 넣어도 이름만 남는다", (await sites()) === "localhost,en.wikipedia.org" && (await options.eval("document.querySelector('#auto-sites').value")) === "localhost\nen.wikipedia.org", await sites());

  // ---------- 문단 하나만 번역 ----------
  const parts = await browser.openPage(here + "/parts");
  await parts.front();
  const start = asked.length;
  // 우클릭하고 메뉴를 누른다. where: 누른 요소를 찾는 식, frameId: 그 프레임
  const pick = async (where, { tab = parts, frameId = 0 } = {}) => {
    await tab.eval(`(${where}).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, cancelable: true })); 1`);
    await browser.contextMenu("dualtr-one", here + "/parts", { frameId });
  };
  const by = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
  const shown = (where) => waitFor("문단 번역", () => parts.eval(`!!(${where}).querySelector(".dualtr-wrapper:not(.dualtr-loading)")?.textContent.includes("가짜 번역")`), 6000).then(() => true, () => false);
  const count = () => parts.eval("document.querySelectorAll('.dualtr-wrapper').length");
  const toast = () => parts.eval("document.querySelector('.dualtr-toast-message')?.textContent ?? ''");

  await pick(by("#plain"));
  check("우클릭한 문단만 번역된다", (await shown(by("#plain"))) && (await count()) === 1 && asked.length === start + 1, `${await count()} / ${asked.slice(start)}`);
  check("번역은 켜지지 않는다", (await badge(await browser.tabIdOf(here + "/parts"))) === "");
  await pick(by("#link"));
  check("링크 위에서 눌러도 그 문단이 번역된다", (await shown(by("#rich"))) && asked.at(-1).includes("<t1>a link inside</t1>"), asked.at(-1));
  await pick(by("#plain .dualtr-wrapper"));
  await waitFor("지움", async () => (await count()) === 1, 3000).catch(() => {});
  check("번역문 위에서 다시 누르면 지운다", (await count()) === 1 && (await parts.eval(`!${by("#plain")}.hasAttribute("data-dualtr-state")`)));
  await pick(by("#plain"));
  check("다시 붙일 때는 모델에게 다시 묻지 않는다", (await shown(by("#plain"))) && asked.length === start + 2, String(asked.length - start));
  await pick(`${by("#host")}.shadowRoot.querySelector("#deep")`);
  check("Shadow DOM 안의 문단도 된다", (await shown(`${by("#host")}.shadowRoot`)) && (await parts.eval(`getComputedStyle(${by("#host")}.shadowRoot.querySelector(".dualtr-wrapper")).display`)) === "block");
  const frameId = await cdp.evaluate(worker, `(async () => { const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(here + "/parts")} }); const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => location.pathname }); return frames.find((f) => f.result === "/page-inner").frameId; })()`);
  const inner = `${by("#frame")}.contentDocument`;
  await parts.eval(`${inner}.querySelector("#second").dispatchEvent(new (${by("#frame")}.contentWindow.MouseEvent)("contextmenu", { bubbles: true, composed: true })); 1`);
  await browser.contextMenu("dualtr-one", here + "/parts", { frameId });
  check("iframe 안의 문단도 된다", (await shown(`${inner}.querySelector("#second")`)) && (await parts.eval(`${inner}.querySelectorAll(".dualtr-wrapper").length`)) === 1);

  const sent = asked.length;
  for (const where of ["#box", "#code", "#field"]) {
    await parts.eval("document.querySelector('.dualtr-toast')?.remove(); 1");
    await pick(by(where));
    await waitFor("안내", async () => (await toast()) !== "", 3000).catch(() => {});
    check(`${where}: 문단이 아니면 안내만 한다`, /문단을 찾지 못했습니다/.test(await toast()) && asked.length === sent && (await parts.eval("!document.querySelector('.dualtr-retry')")), await toast());
  }
  await parts.eval("document.querySelector('.dualtr-toast')?.remove(); 1");

  broken = true;
  await pick(by("#item"));
  await waitFor("오류", async () => (await toast()) !== "", 8000).catch(() => {});
  check("실패하면 까닭을 알리고 빈 줄을 남기지 않는다", /broken on purpose|HTTP 400/.test(await toast()) && (await parts.eval(`!${by("#item")}.querySelector(".dualtr-wrapper")`)), await toast());
  broken = false;
  await parts.eval("document.querySelector('.dualtr-retry').click(); 1");
  check("다시 시도하면 그 문단이 번역된다", (await shown(by("#item"))) && (await toast()) === "");

  // 켜 둔 채 번역을 받는 중인 문단을 지운다 (새 탭: 기억해 둔 번역이 없는 글)
  const waitingPage = await browser.openPage(here + "/page-nine");
  await waitingPage.front();
  let release;
  hold = new Promise((ok) => (release = ok));
  await browser.clickAction(here + "/page-nine");
  await waitFor("받는 중", () => waitingPage.eval("document.querySelectorAll('.dualtr-loading').length === 3"), 5000).catch(() => {});
  await waitingPage.eval("document.querySelector('#first').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true })); 1");
  await browser.contextMenu("dualtr-one", here + "/page-nine", { frameId: 0 });
  await waitFor("지움", () => waitingPage.eval("!document.querySelector('#first .dualtr-wrapper')"), 3000).catch(() => {});
  release();
  hold = null;
  await waitFor("나머지", () => waitingPage.eval("document.querySelectorAll('.dualtr-wrapper:not(.dualtr-loading)').length >= 2"), 6000).catch(() => {});
  await sleep(500);
  const kept = await waitingPage.eval("[...document.querySelectorAll('.dualtr-wrapper')].map((node) => node.parentElement.closest('[id]').id).join()");
  check("받는 중에 지운 문단에는 답이 와도 다시 붙지 않는다", kept === "title,second", kept);
  await waitingPage.close();
  await parts.front();

  // 켜고 끄는 것과 함께
  await browser.clickAction(here + "/parts");
  await waitFor("켬", async () => (await badge(await browser.tabIdOf(here + "/parts"))) === "ON", 5000).catch(() => {});
  await sleep(1200);
  check("켜도 이미 번역한 문단에 번역문이 둘 붙지 않는다", (await parts.eval(`${by("#plain")}.querySelectorAll(".dualtr-wrapper").length`)) === 1);
  await pick(by("#plain"));
  await sleep(800);
  check("켜져 있을 때 지운 문단은 다시 번역되지 않는다", (await parts.eval(`${by("#plain")}.querySelectorAll(".dualtr-wrapper").length`)) === 0);
  await browser.clickAction(here + "/parts");
  await waitFor("끔", async () => (await count()) === 0, 5000).catch(() => {});
  check("끄면 하나씩 번역한 것도 모두 사라진다", (await count()) === 0 && (await parts.eval("!document.querySelector('[data-dualtr-state]')")), String(await count()));

  // ---------- 용어집 ----------
  await options.eval("(() => { document.querySelector('#glossary').value = 'paragraph = 단락\\n\\nKubernetes ='; document.querySelector('#save').click(); })()");
  await waitFor("저장", () => options.eval("document.querySelector('#glossary').value === 'paragraph = 단락\\nKubernetes'"), 5000).catch(() => {});
  const glossary = await cdp.evaluate(worker, "chrome.storage.local.get('settings').then(({ settings }) => JSON.stringify(settings.glossary))");
  check("설정에서 적은 용어가 저장된다", glossary === '[{"from":"paragraph","to":"단락"},{"from":"Kubernetes","to":"Kubernetes"}]', glossary);
  await parts.front();
  const known = asked.length;
  await pick(by("#item"));
  check("용어가 없는 문단은 기억해 둔 번역을 그대로 쓴다", (await shown(by("#item"))) && asked.length === known, String(asked.length - known));
  await pick(by("#plain"));
  check("용어가 든 문단은 그 용어와 함께 새로 묻는다", (await shown(by("#plain"))) && asked.length === known + 1 && systems.at(-1).endsWith("\n- paragraph → 단락"), systems.at(-1).slice(-200));
} catch (err) {
  console.error("중단:", err);
  failures.push("중단");
} finally {
  await browser?.close();
  server.close();
}
console.log(failures.length === 0 ? "모두 통과" : `실패 ${failures.length}개`);
process.exit(failures.length === 0 ? 0 : 1);
