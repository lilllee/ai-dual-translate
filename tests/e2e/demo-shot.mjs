// README 에 넣을 스크린샷을 찍는다: docs/demo.html 을 열어 번역을 켠 화면과 요약 패널.
// 답은 config.local.json 의 실제 모델이 쓴다. 다만 모델 이름이 그림에 찍히지 않도록, 사이에 작은 중계 서버를 두고
// 확장에는 "my-model" 이라는 이름으로 보여 준다 (내 서버의 주소·모델 이름은 저장소에 올리지 않는다).
//   node tests/e2e/demo-shot.mjs [저장할 폴더=docs/images]
//   SCHEME=dark 어두운 화면 · TARGET=ja 번역할 언어 · UI_LANG=en-US 화면 언어
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep, waitFor } from "./harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const REAL = JSON.parse(readFileSync(join(ROOT, "config.local.json"), "utf8")).servers[0];
const outDir = resolve(process.argv[2] ?? join(ROOT, "docs/images"));
const ALIAS = "my-model";
const VIEW = { width: 1180, height: 760, deviceScaleFactor: 1.5, mobile: false };

const base = REAL.baseUrl.replace(/\/+$/, "");
const server = createServer(async (req, res) => {
  if (req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ object: "list", data: [{ id: ALIAS }] }));
  }
  if (req.url === "/v1/chat/completions") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const upstream = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(REAL.apiKey ? { Authorization: `Bearer ${REAL.apiKey}` } : {}) },
      body: JSON.stringify({ ...JSON.parse(raw), model: REAL.models[0] }),
    });
    res.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "application/json" });
    for await (const chunk of upstream.body) res.write(chunk);
    return res.end();
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(join(ROOT, "docs/demo.html")));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await launch({ lang: process.env.UI_LANG ?? "ko" });
try {
  const { cdp, worker, openPage, clickAction, command } = browser;
  const settings = {
    servers: [{ id: "demo", name: "Ollama", baseUrl: origin + "/v1", apiKey: "", body: REAL.body ?? {}, models: [] }],
    selected: { serverId: "demo", model: ALIAS },
    targetLanguage: process.env.TARGET ?? "ko",
  };
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);

  const page = await openPage(origin + "/why-your-extension-forgets-everything");
  await cdp.send("Emulation.setDeviceMetricsOverride", VIEW, page.session);
  // 이 PC 가 어두운 화면이어도 밝게 찍는다 (글이 밝은 바탕이라 패널도 밝아야 어울린다).
  const scheme = process.env.SCHEME ?? "light";
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, page.session);
  const shot = async (name) => {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, page.session);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, name), Buffer.from(data, "base64"));
    console.log(`저장: ${join(outDir, name)}`);
  };

  // 1) 번역: 화면에 보이는 문단이 모두 번역될 때까지
  await clickAction(origin + "/");
  await waitFor(
    "번역",
    () => page.eval("document.querySelectorAll('[data-dualtr-state=done]').length >= 4 && !document.querySelector('[data-dualtr-state=loading]')"),
    120000,
  );
  await sleep(600);
  await shot("translate.png");

  // 2) 요약: 번역을 끄고(원문만 보이게) 패널을 연다
  await clickAction(origin + "/");
  await command("summarize-page", origin + "/");
  const PANEL = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
  await waitFor("요약", () => page.eval(`${PANEL}?.querySelector('.answer')?.dataset.state === 'done'`), 300000);
  await sleep(600);
  await shot("summary.png");
} finally {
  await browser.close();
  server.close();
}
