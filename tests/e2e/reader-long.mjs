// 답이 오래 걸릴 때(30초 넘게)도 끝까지 받는지 검사한다.
// 브라우저는 확장의 service worker 를 30초쯤 조용하면 재운다. 다른 검사는 디버거가 worker 에 붙어 있어
// 이 일이 일어나지 않으므로, 여기서는 디버거를 떼고 실제 사용과 같은 조건에서 본다. (1분쯤 걸린다)
//   npm run test:e2e:long            (SILENCE=100 SECONDS=10 처럼 시간을 바꿀 수 있다)
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep, waitFor } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SILENCE = Number(process.env.SILENCE || 45); // 첫 글자를 보내기 전에 아무것도 보내지 않는 시간(초): 생각하는 모델, 긴 글
const SECONDS = Number(process.env.SECONDS || 15); // 그 뒤 답이 이어지는 시간(초)

// 한참 조용하다가 1초에 한 조각씩 보내는 가짜 모델 서버
const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/v1/chat/completions") {
    req.resume();
    req.on("end", async () => {
      await sleep(SILENCE * 1000);
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (let i = 1; i <= SECONDS && !res.destroyed; i++) {
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: `조각${i} ` } }] })}\n\n`);
        await sleep(1000);
      }
      res.end("data: [DONE]\n\n");
    });
    return;
  }
  if (path !== "/article.html") {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(join(HERE, "article.html")));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

let browser;
let exitCode = 1;
try {
  browser = await launch();
  const { cdp, worker, openPage, tabIdOf, popupUrl } = browser;
  console.log(`브라우저: ${browser.product}`);
  const settings = {
    servers: [{ id: "fake", name: "느린 서버", baseUrl: origin + "/v1", apiKey: "", body: {}, models: ["slow"] }],
    selected: { serverId: "fake", model: "slow" },
  };
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);

  const url = origin + "/article.html";
  const page = await openPage(url);
  const popup = await openPage(popupUrl(await tabIdOf(url)));
  await cdp.send("Target.detachFromTarget", { sessionId: worker }); // 여기부터 worker 는 실제 사용 때처럼 잠들 수 있다

  await popup.eval("(document.querySelector('#summary').click(), true)");
  await sleep(500);
  await popup.close().catch(() => {});
  await page.front();

  const ROOT = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
  const started = Date.now();
  await waitFor("패널", () => page.eval(`!!${ROOT}`), 10000);
  console.log(`\n${SILENCE}초 조용하다가 ${SECONDS}초 동안 이어지는 답 받는 중…`);
  const state = await waitFor(
    "답 끝",
    () => page.eval(`(() => { const a = ${ROOT}.querySelector('.answer'); return a && a.dataset.state !== 'streaming' ? a.dataset.state : null; })()`),
    (SILENCE + SECONDS + 30) * 1000,
  );
  const text = await page.eval(`${ROOT}.querySelector('.thread').innerText`);
  const elapsed = ((Date.now() - started) / 1000).toFixed(0);
  const ok = state === "done" && text.includes(`조각${SECONDS}`);
  console.log(`${ok ? "  ✔" : "  ✖"} 첫 글자까지 ${SILENCE}초 걸리는 답도 끝까지 받는다 (${elapsed}초, 상태 ${state})${ok ? "" : `  →  ${text.slice(-160)}`}`);
  exitCode = ok ? 0 : 1;
} catch (err) {
  console.error(`\n중단: ${err.stack || err.message}`);
} finally {
  await browser?.close();
  server.close();
  process.exit(exitCode);
}
