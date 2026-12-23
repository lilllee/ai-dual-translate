// 웹 글을 브라우저의 사이드 패널에서 읽는 것을 실제 브라우저에서 검사한다 (설정의 읽기 패널 위치).
// 모델은 이 파일 안의 가짜 서버가 맡는다. config.local.json 이 없어도 돈다.
//   npm run test:e2e:side
import { createServer } from "node:http";
import { launch, waitFor } from "./harness.mjs";

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || detail === "" ? "" : `  →  ${detail}`}`);
  if (!ok) failures.push(name);
}

const QUOTE = "The browser stops the worker of page one after thirty idle seconds.";
const page = (name) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Notes on page ${name}</title><style>p { margin: 60px 0 }</style></head><body><main><article>
<h1>Notes on page ${name}</h1>
${Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i + 1} of page ${name} explains one more thing about how extensions wait for an event to arrive.</p>`).join("\n")}
<p>The browser stops the worker of page ${name} after thirty idle seconds.</p>
</article></main></body></html>`;

const requests = [];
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
    const { messages } = JSON.parse(raw);
    requests.push(messages);
    const content = `답 ${requests.length}번.\n\n> "${QUOTE}"\n`;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

let browser;
try {
  browser = await launch({ lang: "ko", keepPage: (url) => url.includes("/side/reader.html") });
  const { cdp, worker } = browser;
  console.log(browser.product);
  const settings = { servers: [{ id: "test", name: "Test", baseUrl: origin + "/v1", models: ["fake"] }], selected: { serverId: "test", model: "fake" }, targetLanguage: "ko" };

  // 설정 화면에서 고른다
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);
  const options = await browser.openPage(browser.extensionUrl("options/options.html"));
  await waitFor("설정 화면", () => options.eval("document.querySelector('#panel-place').value === 'page'"));
  check("처음에는 페이지 위로 되어 있다", true);
  await options.eval("(() => { const s = document.querySelector('#panel-place'); s.value = 'side'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#save').click(); })()");
  const saved = await waitFor("저장", () => cdp.evaluate(worker, "chrome.storage.local.get('settings').then(({ settings }) => settings.panelPlace === 'side')")).catch(() => false);
  check("설정에서 사이드 패널을 골라 저장한다", saved === true);

  const article = await browser.openPage(origin + "/page-one");
  await article.front();
  const tabId = await browser.tabIdOf(origin + "/page-one");
  const press = async (button) => {
    const popup = await browser.openPage(browser.popupUrl(tabId));
    await waitFor("팝업", () => popup.eval("!!document.querySelector('.server')"));
    await article.front();
    await cdp.send("Runtime.evaluate", { expression: `document.getElementById('${button}').click()`, userGesture: true }, popup.session);
  };
  const sideUrl = browser.extensionUrl(`side/reader.html?tab=${tabId}`);
  const sideTargets = async () => (await cdp.send("Target.getTargets")).targetInfos.filter((info) => info.url === sideUrl);

  await press("insight");
  const target = await waitFor("사이드 패널", async () => (await sideTargets())[0], 12000);
  const session = await cdp.attach(target.targetId);
  const root = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
  const q = (expr) => cdp.evaluate(session, `(() => { const root = ${root}; return root ? (${expr}) : null; })()`);
  const done = (count) => waitFor(`답 ${count}개`, () => q(`root.querySelectorAll('.answer[data-state=done]').length === ${count}`), 12000).then(() => true, () => false);
  const kinds = await waitFor("패널의 종류", () => cdp.evaluate(worker, `chrome.runtime.getContexts({ documentUrls: [${JSON.stringify(sideUrl)}] }).then((list) => list.map((c) => c.contextType).join())`), 5000).catch(() => "");
  check("팝업에서 누르면 브라우저의 사이드 패널에 열린다", kinds === "SIDE_PANEL", kinds);
  check("그 탭의 글을 읽고 답한다", (await done(1)) && requests.length === 1 && requests[0][1].content.includes("Paragraph 30 of page one"), String(requests.length));
  check("페이지 위에는 패널이 없다", (await article.eval("!document.querySelector('.dualtr-panel-host')")) === true);
  check("제목은 그 글의 제목이다", (await q("root.querySelector('.title').textContent")) === "Notes on page one", await q("root.querySelector('.title').textContent"));

  await q("root.querySelector('.jump')?.click()");
  const jumped = await waitFor("인용 자리", () => article.eval("String(getSelection()).includes('after thirty idle seconds') && scrollY > 0"), 5000).catch(() => false);
  check("인용을 누르면 옆의 페이지에서 그 자리를 보여 준다", jumped === true, `${await q("root.querySelector('.jump')?.textContent ?? root.querySelector('.answer').innerHTML")} / ${await article.eval("scrollY + ' ' + String(getSelection())")}`);

  // 이어서 묻고, 열려 있는 채로 다른 단추를 누른다
  await q("(() => { const box = root.querySelector('.ask textarea'); box.value = '왜 멈추나요?'; box.dispatchEvent(new Event('input', { bubbles: true })); root.querySelector('.ask button[type=submit], .ask button').click(); })()");
  check("이어서 물을 수 있다", await done(2), await q("root.querySelector('.thread').innerText"));
  await press("summary");
  await waitFor("요약 요청", () => requests.length === 3, 8000).catch(() => {});
  await done(1);
  check("열려 있는 채로 다른 것을 누르면 그 패널이 이어서 한다", (await sideTargets()).length === 1 && (await sideTargets())[0].targetId === target.targetId && /Summarize/.test(requests[2]?.[1].content ?? ""), String(requests.length));
  await q("root.querySelector('[data-mode=insight]').click()");
  check("하던 대화가 그대로 있다", (await done(2)) && requests.length === 3, String(requests.length));

  // 다른 탭에 다녀온다
  const elsewhere = await browser.openPage(origin + "/page-four");
  await elsewhere.front();
  await new Promise((ok) => setTimeout(ok, 700));
  await article.front();
  await new Promise((ok) => setTimeout(ok, 700));
  check("다른 탭에 다녀와도 대화가 남아 있다", (await sideTargets())[0]?.targetId === target.targetId && (await done(2)), JSON.stringify((await sideTargets()).map((info) => info.targetId === target.targetId)));

  // 탭이 다른 글로 넘어간다
  await cdp.evaluate(worker, `chrome.tabs.update(${tabId}, { url: ${JSON.stringify(origin + "/page-two")} }).then(() => true)`);
  const moved = await waitFor("넘어간 것", () => q("[...root.querySelectorAll('.originrow')].some((row) => !row.hidden && row.textContent.includes('다른 글로 넘어갔습니다'))"), 8000).catch(() => false);
  check("탭이 다른 글로 넘어가면 알리기만 하고 읽지 않는다", moved === true && requests.length === 3 && (await done(2)), String(requests.length));
  await waitFor("둘째 글", () => article.eval("document.title === 'Notes on page two' && document.readyState === 'complete'").catch(() => false));
  await q("[...root.querySelectorAll('.originrow button')].find((button) => button.textContent === '지금 글 읽기').click()");
  await waitFor("새 글 요청", () => requests.length === 4, 8000).catch(() => {});
  check("누르면 지금 글을 읽는다", (await done(1)) && requests[3]?.[1].content.includes("Paragraph 30 of page two") && (await q("root.querySelector('.title').textContent")) === "Notes on page two", await q("root.querySelector('.source').innerText"));
  check("새 글을 읽으면 알림이 사라진다", (await q("[...root.querySelectorAll('.originrow')].some((row) => !row.hidden && row.textContent.includes('넘어갔습니다'))")) === false);

  // 브라우저가 사이드 패널을 열어 주지 않으면 (누른 것이 아닐 때) 페이지 위에 연다
  const other = await browser.openPage(origin + "/page-three");
  await other.front();
  await browser.command("summarize-page", origin + "/page-three");
  const onPage = await waitFor("페이지 위의 패널", () => other.eval(`!!${root}?.querySelector('.answer[data-state=done]')`), 12000).catch(() => false);
  check("사이드 패널을 열 수 없으면 페이지 위에 연다", onPage === true);

  // 닫기
  await article.front();
  await q("root.querySelector('header button[aria-label]')?.click()").catch(() => {});
  const closed = await waitFor("닫힘", async () => (await sideTargets()).length === 0, 5000).catch(() => false);
  check("닫기를 누르면 사이드 패널이 닫힌다", closed === true);
} catch (err) {
  console.error("중단:", err);
  failures.push("중단");
} finally {
  await browser?.close();
  server.close();
}
console.log(failures.length === 0 ? "모두 통과" : `실패 ${failures.length}개`);
process.exit(failures.length === 0 ? 0 : 1);
