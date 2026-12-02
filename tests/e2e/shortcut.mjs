// 단축키(Alt+A)를 실제 키 입력으로 눌러 번역이 켜지는지 확인한다.
// CDP 로 보낸 키는 브라우저 단축키로 처리되지 않으므로, 창을 띄우고 OS 수준 키 입력을 보낸다.
//   npm run test:shortcut
// 주의: Edge 창이 몇 초 동안 앞으로 나와 키보드 포커스를 가져간다. 그동안 치는 키는 그 창으로 들어간다.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { launch, sleep, waitFor } from "./harness.mjs";

process.env.HEADED = "1";
const TITLE = "Dual Translate e2e fixture";

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(new URL("./fixture.html", import.meta.url)));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const origin = `http://127.0.0.1:${server.address().port}`;

// 창을 앞으로 가져온 뒤에만 키를 보낸다 (press-key.ps1 참조). 가상 키 코드: Alt=0x12, A=0x41, X=0x58
const VK = { alt: 0x12, a: 0x41, x: 0x58 };
function pressInBrowser(key, modifiers = []) {
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", fileURLToPath(new URL("./press-key.ps1", import.meta.url))];
  args.push("-Title", TITLE, "-Key", String(key));
  if (modifiers.length) args.push("-Modifiers", modifiers.join(","));
  return execFileSync("powershell", args, { encoding: "utf8" }).trim();
}

const browser = await launch();
let ok = false;
try {
  const { cdp, worker, openPage, badge } = browser;
  console.log(`브라우저: ${browser.product}`);
  const commands = await cdp.evaluate(worker, "chrome.commands.getAll()");
  console.log(`등록된 단축키: ${JSON.stringify(commands)}`);

  const page = await openPage(origin + "/fixture.html");
  await page.front();
  const [tab] = await cdp.evaluate(worker, `chrome.tabs.query({ url: ${JSON.stringify(origin + "/*")} })`);

  // 페이지가 키 입력을 받는지도 함께 본다 (브라우저가 단축키로 가로채면 페이지에는 오지 않는다).
  await page.eval(`window.__keys = []; addEventListener('keydown', e => __keys.push((e.altKey ? 'Alt+' : '') + e.key), true)`);

  // 진단용: 키가 창까지 가는지(x), 브라우저가 onClicked 를 발생시키는지 따로 센다.
  await cdp.evaluate(worker, "globalThis.__clicked = 0; chrome.action.onClicked.addListener(() => { globalThis.__clicked++; }); 1");
  console.log(`일반 키 입력(x): ${pressInBrowser(VK.x)}`);
  await sleep(500);
  console.log(`  페이지가 본 키: ${JSON.stringify(await page.eval("window.__keys"))}, 포커스: ${await page.eval("document.hasFocus()")}`);

  console.log(`키 입력: ${pressInBrowser(VK.a, [VK.alt])}`);
  await sleep(2500);
  const state = {
    onClickedFired: await cdp.evaluate(worker, "globalThis.__clicked"),
    badge: await badge(tab.id),
    wrappers: await page.eval("document.querySelectorAll('.dualtr-wrapper').length"),
    keysSeenByPage: await page.eval("window.__keys"),
  };
  console.log(`Alt+A 후: ${JSON.stringify(state)}`);
  ok = state.badge === "ON" && state.wrappers > 0;

  if (ok) {
    await waitFor("번역 완료", () => page.eval("document.querySelectorAll('.dualtr-loading').length === 0"), 30000);
    console.log(`키 입력: ${pressInBrowser(VK.a, [VK.alt])}`);
    await sleep(1500);
    const off = { badge: await badge(tab.id), wrappers: await page.eval("document.querySelectorAll('.dualtr-wrapper').length") };
    console.log(`Alt+A 한 번 더: ${JSON.stringify(off)}`);
    ok = off.badge === "" && off.wrappers === 0;
  }
  console.log(ok ? "\n단축키로 켜고 끄기: 통과" : "\n단축키로 켜고 끄기: 실패");
} finally {
  await browser.close();
  server.close();
  process.exit(ok ? 0 : 1);
}
