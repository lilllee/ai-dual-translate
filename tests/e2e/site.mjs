// 이 사이트는 항상 번역: 고른 사이트의 글이 열자마자 번역되는지 실제 브라우저에서 검사한다.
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

const asked = []; // 번역해 달라고 온 문단
const server = createServer((req, res) => {
  const name = req.url.match(/^\/page-(\w+)/)?.[1];
  if (name) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(page(name));
  }
  if (req.url !== "/v1/chat/completions") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end('{"data":[{"id":"fake"}]}');
  }
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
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
} catch (err) {
  console.error("중단:", err);
  failures.push("중단");
} finally {
  await browser?.close();
  server.close();
}
console.log(failures.length === 0 ? "모두 통과" : `실패 ${failures.length}개`);
process.exit(failures.length === 0 ? 0 : 1);
