// 처음 쓰는 사람이 거치는 길을 실제 브라우저에서 검사한다: 첫 설치 안내, 설정 화면(서버 추가·연결 확인·언어), 영어 화면.
// 모델은 이 파일 안의 가짜 서버가 맡는다. config.local.json 이 없어도 돈다.
//   npm run test:e2e:setup
//   BROWSER="C:\...\chrome.exe" HEADED=1 npm run test:e2e:setup
import { createServer } from "node:http";
import { launch, waitFor } from "./harness.mjs";

const failures = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${ok || detail === "" ? "" : `  →  ${detail}`}`);
  if (!ok) failures.push(name);
}

// ---------- 가짜 모델 서버 ----------
//   /v1/...          키(test-key)가 맞아야 답한다
//   /blocked/v1/...  모델 목록은 주지만 요청은 내용 없는 403 으로 막는다 (Ollama 의 출처 검사와 같은 모양)
//   /quick/v1/...    짧은 번역에 일반 JSON 으로 답한다
//   /reasoning/v1/... 짧은 번역에 추론 내용과 함께 답한다
//   /slow/v1/...     0.4초 뒤에 답하고, 한꺼번에 몇 개를 받았는지 센다
const requests = [];
const slow = { now: 0, most: 0, texts: [] };
const longPage = (name) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title></head><body><main><article>
${Array.from({ length: 24 }, (_, i) => `<p>Paragraph ${i + 1} of the ${name} page explains one more thing about how requests wait for their turn.</p>`).join("\n")}
</article></main></body></html>`;
const LONG_PAGES = { "/long-first": longPage("first"), "/long-second": longPage("second") };
const JSON_TYPE = { "content-type": "application/json" };
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Service workers in extensions</title></head><body><main><article>
<h1>Service workers in extensions</h1>
<p id="en">The service worker is the extension's event handler, and the browser starts it only when an event arrives.</p>
<p id="ja">サービスワーカーは拡張機能のイベントハンドラーであり、イベントが届いたときだけ起動します。</p>
<p id="more">Because it is stopped while idle, anything it needs later has to be written to storage rather than kept in memory.</p>
<p id="last">Long requests must begin to answer within thirty seconds, which is why replies are streamed back piece by piece.</p>
</article></main></body></html>`;

const server = createServer((req, res) => {
  const blocked = req.url.startsWith("/blocked/");
  const reasoning = req.url.startsWith("/reasoning/");
  const shortReply = reasoning || req.url.startsWith("/quick/");
  const path = req.url.replace(/^\/(blocked|quick|reasoning|slow)/, "");
  if (path === "/v1/models") {
    if (!blocked && req.headers.authorization !== "Bearer test-key") {
      res.writeHead(401, JSON_TYPE);
      return res.end(JSON.stringify({ error: { message: "invalid api key" } }));
    }
    res.writeHead(200, JSON_TYPE);
    return res.end(JSON.stringify({ object: "list", data: [{ id: "fake-gpt" }, { id: "fake-mini" }] }));
  }
  if (path === "/v1/chat/completions") {
    if (blocked) {
      res.writeHead(403);
      return res.end();
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      if (!Array.isArray(body.messages)) {
        res.writeHead(400, JSON_TYPE); // 연결 확인이 보내는 빈 요청
        return res.end(JSON.stringify({ error: { message: "model is required" } }));
      }
      if (shortReply && body.stream === false) {
        const message = { content: "안녕하세요." };
        if (reasoning) message.reasoning_content = "가짜 추론";
        res.writeHead(200, JSON_TYPE);
        return res.end(JSON.stringify({ choices: [{ message }] }));
      }
      requests.push(body);
      const reading = body.messages[0].content.startsWith("You help a reader");
      const paragraphs = body.messages.at(-1).content.split("\n\n%%\n\n").length;
      const reply = reading ? "## 要約\n\nテストの答えです。" : Array.from({ length: paragraphs }, (_, i) => `偽の翻訳 ${i + 1}`).join("\n\n%%\n\n");
      if (req.url.startsWith("/slow/")) {
        slow.texts.push(body.messages.at(-1).content);
        slow.most = Math.max(slow.most, ++slow.now);
        await new Promise((ok) => setTimeout(ok, 400));
        slow.now--;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`);
    });
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(LONG_PAGES[path] ?? PAGE);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

const fake = (over = {}) => ({ id: "fake", name: "Fake server", baseUrl: origin + "/v1", apiKey: "test-key", body: {}, models: [], ...over });
const PANEL = "document.querySelector('.dualtr-panel-host')?.shadowRoot";

let browser;
let exitCode = 1;
try {
  // ===== 한국어 화면 (이 PC 의 언어를 따르지 않도록 정해 준다) =====
  browser = await launch({ lang: "ko" });
  const { cdp, worker, openPage, clickAction, command, extensionUrl, strays } = browser;
  console.log(`브라우저: ${browser.product}`);
  const stored = () => cdp.evaluate(worker, "chrome.storage.local.get('settings').then((s) => s.settings ?? null)");
  const store = (settings) => cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);

  console.log("\n[1] 처음 설치했을 때");
  const welcomeUrl = extensionUrl("options/options.html?welcome=1");
  await waitFor("설정 화면이 열림", () => strays.includes(welcomeUrl), 10000).catch(() => {});
  check("설치하면 설정 화면이 안내와 함께 열린다", strays.includes(welcomeUrl), JSON.stringify(strays));
  check("아직 아무것도 저장하지 않았다", (await stored()) === null);

  console.log("\n[2] 설정 화면");
  await store({ servers: [fake()], selected: { serverId: "fake", model: "fake-gpt" } });
  const options = await openPage(welcomeUrl);
  const q = (expr) => options.eval(expr);
  check("안내가 보인다", (await q("!document.querySelector('#welcome').hidden && document.querySelector('#welcome h2').textContent")) === "세 단계면 시작합니다");
  check("안내는 세 단계다", (await q("[...document.querySelectorAll('#welcome li')].filter((li) => li.textContent.trim()).length")) === 3);
  check("화면 언어가 한국어다", (await q("document.documentElement.lang + '|' + document.title")) === "ko|Dual Translate — 설정", await q("document.documentElement.lang + '|' + document.title"));
  check("문구가 빠진 곳이 없다", (await q("[...document.querySelectorAll('[data-i18n]')].filter((n) => !n.textContent.trim()).length")) === 0);

  const languages = await q("[...document.querySelector('#language').options].map((o) => o.value)");
  check("번역할 언어를 고를 수 있다", languages.length === 8 && languages.includes("ko") && languages.includes("en") && languages.includes("ja"), JSON.stringify(languages));
  check("처음 값은 브라우저 언어(한국어)를 따른다", (await q("document.querySelector('#language').value")) === "ko", await q("document.querySelector('#language').value"));

  const presets = await q("[...document.querySelectorAll('#presets button')].map((b) => b.dataset.preset ?? b.textContent)");
  check("흔히 쓰는 서버를 골라 추가할 수 있다", JSON.stringify(presets) === JSON.stringify(["ollama", "lmstudio", "vllm", "openai", "openrouter", "직접 입력"]), JSON.stringify(presets));

  const cards = () => q("[...document.querySelectorAll('#servers .server')].map((c) => c.querySelector('[name=name]').value + '|' + c.querySelector('[name=baseUrl]').value)");
  const lastResult = () => q("[...document.querySelectorAll('#servers .server')].at(-1).querySelector('[data-role=result]').textContent");
  const setLast = (name, value) =>
    q(`(() => { const f = [...document.querySelectorAll('#servers .server')].at(-1).querySelector('[name=${name}]'); f.value = ${JSON.stringify(value)}; })()`);
  const testLast = async (done) => {
    await q("[...document.querySelectorAll('#servers .server')].at(-1).querySelector('[name=test]').click()");
    await waitFor("연결 확인", async () => done.test(await lastResult()), 15000).catch(() => {});
    return lastResult();
  };

  await q("document.querySelector('[data-preset=lmstudio]').click()");
  check("LM Studio 를 고르면 주소가 채워진 서버가 생긴다", (await cards()).at(-1) === "LM Studio|http://127.0.0.1:1234/v1", JSON.stringify(await cards()));
  await q("document.querySelector('[data-preset=openai]').click()");
  check("API 키가 필요한 서버는 키 칸으로 간다", (await q("document.activeElement?.name")) === "apiKey" && (await cards()).at(-1) === "OpenAI API|https://api.openai.com/v1", await q("document.activeElement?.name"));
  await q("[...document.querySelectorAll('#servers .server')].slice(1).forEach((c) => c.querySelector('[name=remove]').click())");

  // 직접 입력: 요청을 막는 서버 / 키가 틀린 서버 / 되는 서버
  await q("[...document.querySelectorAll('#presets button')].at(-1).click()");
  await setLast("name", "Blocked");
  await setLast("baseUrl", origin + "/blocked/v1");
  const blockedResult = await testLast(/OLLAMA_ORIGINS|연결/);
  check("모델 목록은 주고 요청은 막는 서버를 연결 확인이 잡아낸다", /HTTP 403/.test(blockedResult) && /OLLAMA_ORIGINS/.test(blockedResult), blockedResult);

  const squeezed = await q("(() => { const row = [...document.querySelectorAll('#servers .server')].at(-1).querySelector('.row'); return [...row.querySelectorAll('button')].map((b) => b.offsetHeight > document.querySelector('#save').offsetHeight + 2); })()");
  check("안내가 길어도 단추 글자가 두 줄로 눌리지 않는다", squeezed.every((tall) => !tall), JSON.stringify(squeezed));

  await setLast("baseUrl", origin + "/quick/v1");
  await setLast("apiKey", "wrong-key");
  const deniedResult = await testLast(/연결/);
  check("키가 틀리면 연결 안 됨 (401)", /연결 안 됨/.test(deniedResult) && /401/.test(deniedResult), deniedResult);

  await setLast("apiKey", "test-key");
  const okResult = await testLast(/연결됨/);
  check("짧은 번역이 성공하면 모델 수·모델 이름·응답 시간이 보인다", /연결됨 — 모델 2개 · fake-gpt 응답 \d+\.\d초/.test(okResult), okResult);

  const lastCard = "[...document.querySelectorAll('#servers .server')].at(-1)";
  const advice = `${lastCard}.querySelector('[data-role=advice]')`;
  const apply = `${advice}?.querySelector('button')`;
  const bodyValue = () => q(`${lastCard}.querySelector('[name=body]').value`);
  await setLast("baseUrl", origin + "/reasoning/v1");
  const reasoningResult = await testLast(/연결됨/);
  const adviceText = await q(`!${advice}?.hidden && ${advice}?.innerText`);
  const applyLabel = await q(`${apply}?.textContent`);
  check("추론 응답에는 별도 안내 줄과 vLLM · Qwen 값 넣기 단추가 보인다", /fake-gpt/.test(reasoningResult) && /추론/.test(adviceText) && /vLLM.*Qwen.*값 넣기/.test(applyLabel), adviceText);

  await setLast("body", "{");
  await q(`${apply}?.click()`);
  check("추가 요청 값이 잘못된 JSON이면 입력을 유지하고 오류를 표시한다", (await bodyValue()) === "{" && /JSON/.test(await q("document.querySelector('#saved.status.bad')?.textContent")));

  await setLast("body", JSON.stringify({ temperature: 0.4, chat_template_kwargs: { preserve: true, enable_thinking: true } }));
  await q(`${apply}?.click()`);
  const updatedBody = JSON.parse(await bodyValue());
  check("값 넣기는 기존 키를 살리고 추론만 끈다", Math.abs(updatedBody.temperature - 0.4) < 1e-9 && updatedBody.chat_template_kwargs?.preserve === true && updatedBody.chat_template_kwargs?.enable_thinking === false, JSON.stringify(updatedBody));
  check("값 넣기만으로 서버 설정이 저장되지는 않는다", (await stored())?.servers.length === 1);

  await setLast("baseUrl", origin + "/quick/v1");
  await testLast(/연결됨/);
  check("연결을 다시 확인하면 앞서 나온 추론 안내가 사라진다", (await q(`${advice}?.hidden`)) === true);

  await setLast("baseUrl", origin + "/blocked/v1");
  await setLast("apiKey", "");
  await q("document.querySelector('[data-preset=vllm]').click()");
  const concurrencyField = `${lastCard}.querySelector('[name=concurrency]')`;
  check("vLLM 프리셋 카드는 동시 요청 수가 4다", (await q(`${concurrencyField}?.value`)) === "4");
  await q(`{ const field = ${concurrencyField}; if (field) field.value = '3'; }`);
  await setLast("baseUrl", origin + "/quick/v1");
  const vllmId = await q(`${lastCard}.dataset.id`);
  await q("document.querySelector('#language').value = 'ja'");
  await q("document.querySelector('#save').click()");
  await waitFor("저장", async () => (await stored())?.targetLanguage === "ja", 5000).catch(() => {});
  const saved = await stored();
  check("고른 언어가 저장된다", saved?.targetLanguage === "ja", JSON.stringify(saved?.targetLanguage));
  check("추가한 서버가 저장되고, 고른 모델은 그대로다", saved?.servers.length === 3 && saved.servers[1].name === "Blocked" && saved.selected.model === "fake-gpt", JSON.stringify(saved?.servers.map((s) => s.name)));
  check("저장했다고 알려 준다", (await q("document.querySelector('#saved').textContent")) === "저장했습니다.");
  check("저장한 vLLM 서버의 동시 요청 수는 3이다", saved?.servers.find((entry) => entry.id === vllmId)?.concurrency === 3);
  await store({ ...saved, selected: { serverId: vllmId, model: "fake-gpt" } });
  const batch = await q("chrome.runtime.sendMessage({ type: 'dualtr:getConfig' }).then(({ batch }) => batch)");
  check("고른 서버의 동시 요청 수 3을 service worker에서 받는다", batch.maxConcurrentRequests === 3, JSON.stringify(batch));
  await store(saved);

  const plain = await openPage(extensionUrl("options/options.html"));
  check("다음부터는 안내 없이 열린다", (await plain.eval("document.querySelector('#welcome').hidden")) === true);
  check("저장한 언어가 골라져 있다", (await plain.eval("document.querySelector('#language').value")) === "ja");
  for (const [width, height] of [[1280, 720], [360, 520], [240, 480]]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, plain.session);
    const layout = await plain.eval(`(() => {
      window.scrollTo(0, 0);
      const toolbar = document.querySelector('.actions').getBoundingClientRect();
      const vault = document.querySelector('#vault-section').getBoundingClientRect();
      const save = document.querySelector('#save');
      save.scrollIntoView({ block: "end" });
      const button = save.getBoundingClientRect();
      return {
        overlap: Math.round(vault.bottom - toolbar.top),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        saveReachable: save.contains(document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2)),
      };
    })()`);
    check(`${width}px에서 설정이 겹치거나 넘치지 않고 저장 버튼을 누를 수 있다`, layout.overlap <= 0 && layout.overflow === 0 && layout.saveReachable, JSON.stringify(layout));
  }
  await plain.close();

  console.log("\n[3] 고른 언어로 번역 · 요약");
  const page = await openPage(origin + "/article.html");
  await clickAction(origin + "/article.html");
  const state = (id) => page.eval(`document.querySelector('#${id}').dataset.dualtrState ?? null`);
  await waitFor("번역", async () => (await state("en")) === "done", 20000).catch(() => {});
  const translateRequest = requests.find((body) => body.messages[0].content.startsWith("You translate"));
  check("번역 요청이 고른 언어(일본어)로 간다", /into Japanese/.test(translateRequest?.messages[0].content ?? ""), translateRequest?.messages[0].content.slice(0, 80));
  check("번역문에 그 언어 표시가 붙는다", (await page.eval("document.querySelector('#en .dualtr-wrapper')?.lang")) === "ja");
  check("이미 일본어인 문단은 보내지 않는다", (await state("ja")) === "skipped" && !requests.some((body) => body.messages.at(-1).content.includes("サービスワーカー")), await state("ja"));

  await command("summarize-page", origin + "/article.html");
  await waitFor("요약", () => page.eval(`${PANEL}?.querySelector('.answer')?.dataset.state === 'done'`), 20000).catch(() => {});
  const readRequest = requests.find((body) => body.messages[0].content.startsWith("You help a reader"));
  check("요약 요청도 고른 언어로 간다", /Write in Japanese/.test(readRequest?.messages[0].content ?? ""), readRequest?.messages[0].content.slice(0, 120));
  const answerStyle = await page.eval(`(() => { const a = ${PANEL}.querySelector('.answer'); return a.lang + '|' + getComputedStyle(a).wordBreak; })()`);
  check("일본어 답은 글자 사이에서 줄이 꺾인다 (한국어처럼 낱말 단위로 묶지 않는다)", answerStyle === "ja|normal", answerStyle);
  check("한국어·영어가 아닌 언어는 소제목을 옮겨 쓰라고 시킨다", /Translate each heading into Japanese/.test(readRequest?.messages[1].content ?? ""));

  console.log("\n[3-1] 두 탭을 함께 번역할 때");
  const before = await stored();
  await store({ ...before, servers: [...before.servers, fake({ id: "slow", name: "Slow", baseUrl: origin + "/slow/v1", concurrency: 2 })], selected: { serverId: "slow", model: "fake-gpt" } });
  const pages = [];
  for (const name of ["first", "second"]) {
    pages.push(await openPage(`${origin}/long-${name}`));
    await clickAction(`${origin}/long-${name}`);
    // 가려진 탭에서는 문단이 화면에 들어왔다는 알림이 오지 않는다: 요청이 시작된 뒤에 다음 탭을 연다.
    await waitFor("요청 시작", () => slow.texts.some((text) => text.includes(`the ${name} page`)), 10000).catch(() => {});
  }
  const shown = (tab) => tab.eval("[...document.querySelectorAll('p')].filter((p) => p.getBoundingClientRect().top < innerHeight).every((p) => p.dataset.dualtrState === 'done')");
  for (const [tab, which] of [[pages[1], "보고 있는 탭"], [pages[0], "먼저 켠 탭"]]) {
    await tab.front();
    await waitFor("번역", () => shown(tab), 20000).catch(() => {});
    check(`${which}의 보이는 문단이 모두 번역된다`, await shown(tab));
  }
  check("두 탭을 합쳐도 서버에 한꺼번에 가는 요청은 정한 수(2)까지다", slow.most === 2, `가장 많을 때 ${slow.most}개, 모두 ${slow.texts.length}개`);
  for (const tab of pages) await tab.close();
  await store(before);

  console.log("\n[4] 요청을 막는 서버를 골랐을 때");
  await store({ ...(await stored()), selected: { serverId: saved.servers[1].id, model: "fake-gpt" } });
  await page.eval(`(() => {
    const p = document.createElement('p');
    p.textContent = 'A paragraph added after the reader picked a server that refuses requests from extensions.';
    document.querySelector('article').append(p);
  })()`);
  const toast = await waitFor("안내", () => page.eval("document.querySelector('.dualtr-toast')?.textContent ?? null"), 20000).catch(() => null);
  check("번역이 멈추고, 무엇을 하면 되는지 알려 준다", !!toast && /HTTP 403/.test(toast) && /OLLAMA_ORIGINS/.test(toast), String(toast));
  await browser.close();

  // ===== 영어 화면 =====
  console.log("\n[5] 브라우저가 한국어가 아닐 때");
  browser = await launch({ lang: "en-US" });
  {
    const { cdp, worker, openPage, command, extensionUrl, popupUrl, tabIdOf } = browser;
    const manifest = await cdp.evaluate(worker, "JSON.stringify([chrome.runtime.getManifest().name, chrome.i18n.getUILanguage()])");
    check("확장 이름이 영어로 보인다", /translation under the original/.test(manifest), manifest);

    const options = await openPage(extensionUrl("options/options.html?welcome=1"));
    check("설정 화면이 영어다", (await options.eval("document.querySelector('#welcome h2').textContent")) === "Three steps to start");
    check("번역할 언어의 처음 값이 영어다", (await options.eval("document.querySelector('#language').value")) === "en");
    check("영어 화면에 한글이 남아 있지 않다", !/[가-힣]/.test(await options.eval("document.querySelector('main').innerText.replace('한국어', '')")), await options.eval("document.querySelector('main').innerText"));

    await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify({ servers: [fake()], selected: { serverId: "fake", model: "fake-gpt" }, targetLanguage: "ja" })} })`);
    const page = await openPage(origin + "/article.html");
    const popup = await openPage(popupUrl(await tabIdOf(origin + "/article.html")));
    await waitFor("팝업", () => popup.eval("!document.querySelector('#toggle').disabled"), 10000).catch(() => {});
    check("팝업이 영어다", (await popup.eval("document.querySelector('#toggle').textContent + '|' + document.querySelector('#summary').textContent")) === "Translate this tab|Summarize this page", await popup.eval("document.querySelector('#toggle').textContent"));
    await popup.close();

    await page.front();
    await command("summarize-page", origin + "/article.html");
    await waitFor("패널", () => page.eval(`!!${PANEL}?.querySelector('[role=tab]')`), 15000).catch(() => {});
    const tabs = await page.eval(`[...${PANEL}.querySelectorAll('[role=tab]')].map((b) => b.textContent).join('|')`);
    check("읽기 패널이 영어다", tabs === "Summary|Analysis|Insights|Ask", tabs);

    const selectedTab = () => page.eval(`(() => {
      const root = ${PANEL};
      const tab = root.querySelector('[role=tab][aria-selected=true]');
      const active = [...root.querySelectorAll('[role=tab]')].filter((item) => item.tabIndex === 0);
      const labelledBy = root.querySelector('[role=tabpanel]').getAttribute('aria-labelledby');
      return active.length === 1 && active[0] === tab && labelledBy === tab.id ? tab.dataset.mode : null;
    })()`);
    const focusedTab = () => page.eval(`${PANEL}.activeElement?.dataset.mode`);
    await page.eval(`${PANEL}.querySelector('[role=tab][aria-selected=true]').focus()`);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight" }, page.session);
    check("방향키는 분석 탭으로 포커스만 옮긴다", (await focusedTab()) === "analysis" && (await selectedTab()) === "summary");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }, page.session);
    check("Enter로 분석 탭을 선택한다", (await selectedTab()) === "analysis");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "End" }, page.session);
    check("End 키로 마지막 탭(묻기)에 포커스를 옮긴다", (await focusedTab()) === "ask");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Home" }, page.session);
    check("Home 키로 요약 탭에 포커스를 옮긴다", (await focusedTab()) === "summary");
  }

  console.log(failures.length ? `\n실패 ${failures.length}건:\n - ${failures.join("\n - ")}` : "\n모든 항목 통과");
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.error(`\n중단: ${err.stack}`);
} finally {
  await browser?.close();
  server.close();
  process.exit(exitCode);
}
