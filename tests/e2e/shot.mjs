// 실제 사이트에서 번역을 켠 화면을 캡처한다 (눈으로 확인하는 용도).
//   node tests/e2e/shot.mjs <URL> <저장할.png> [기다릴 초=12] [스크롤 px=0]
import { writeFileSync } from "node:fs";
import { launch, sleep } from "./harness.mjs";

const [url, outPath, waitSeconds = "12", scrollY = "0"] = process.argv.slice(2);
if (!url || !outPath) {
  console.error("사용법: node tests/e2e/shot.mjs <URL> <저장할.png> [기다릴 초] [스크롤 px]");
  process.exit(2);
}

const browser = await launch();
try {
  const { cdp, openPage, clickAction, badge } = browser;
  const page = await openPage(url);
  if (Number(scrollY)) await page.eval(`window.scrollTo(0, ${Number(scrollY)})`);
  const tabId = await clickAction(new URL(url).origin + "/");
  await sleep(Number(waitSeconds) * 1000);

  const stats = await page.eval(`({
    done: document.querySelectorAll('[data-dualtr-state=done]').length,
    loading: document.querySelectorAll('[data-dualtr-state=loading]').length,
    skipped: document.querySelectorAll('[data-dualtr-state=skipped]').length,
    pending: document.querySelectorAll('[data-dualtr-state=pending]').length,
    failed: document.querySelectorAll('[data-dualtr-state=failed]').length,
    toast: document.querySelector('.dualtr-toast')?.textContent ?? null,
    inNav: document.querySelectorAll('nav .dualtr-wrapper, button .dualtr-wrapper').length,
    samples: [...document.querySelectorAll('[data-dualtr-state=done]')].slice(0, 6).map(b => {
      const w = b.querySelector('.dualtr-wrapper');
      const original = b.innerText.replace(w.innerText, '').replace(/\\s+/g, ' ').trim();
      return b.localName + ': ' + original.slice(0, 70) + ' → ' + w.textContent.slice(0, 70);
    }),
  })`);
  console.log(`배지: ${JSON.stringify(await badge(tabId))}`);
  console.log(JSON.stringify(stats, null, 2));

  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, page.session);
  writeFileSync(outPath, Buffer.from(data, "base64"));
  console.log(`저장: ${outPath}`);
} finally {
  await browser.close();
}
