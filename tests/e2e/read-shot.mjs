// 실제 사이트에서 읽기 패널(요약·분석)을 열어 본문 추출 결과와 화면을 확인한다 (눈으로 보는 용도).
//   node tests/e2e/read-shot.mjs <URL> [저장할.png] [summary|analysis] [이어 물을 질문]
// png 를 주지 않으면 모델을 부르지 않고, 뽑아낸 본문만 보여 준다.
import { writeFileSync } from "node:fs";
import { launch, sleep, waitFor } from "./harness.mjs";

const [url, outPath, mode = "summary", question] = process.argv.slice(2);
if (!url) {
  console.error("사용법: node tests/e2e/read-shot.mjs <URL> [저장할.png] [summary|analysis]");
  process.exit(2);
}

const browser = await launch();
try {
  const { cdp, worker, openPage, command } = browser;
  const page = await openPage(url);
  if (process.env.SCHEME) {
    // SCHEME=light | dark : 밝은·어두운 화면에서의 모습을 본다 (기본은 이 PC 의 설정)
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: process.env.SCHEME }] }, page.session);
  }
  await sleep(2500); // 늦게 그려지는 본문
  const tabId = await cdp.evaluate(worker, "chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab.id)");

  // 확장이 하는 것과 같은 방식으로 본문을 뽑아 본다.
  const frames = await cdp.evaluate(
    worker,
    `chrome.scripting.executeScript({
      target: { tabId: ${tabId}, allFrames: true },
      func: () => globalThis.__dualtrArticle?.extract(document, { maxChars: 120000 }) ?? null,
    }).then((results) => {
      const frames = results.map(({ frameId, result }) => ({ frameId, article: result }));
      const picked = globalThis.__dualtrArticle.pickFrame(frames);
      return { frames: frames.map((f) => f.frameId + ':' + (f.article?.chars ?? 0)), picked };
    })`,
  );
  const article = frames.picked?.article;
  console.log(`프레임별 글자 수: ${frames.frames.join(", ")}  →  고른 프레임 ${frames.picked?.frameId ?? "없음"}`);
  if (!article) {
    console.log("본문을 찾지 못했습니다.");
  } else {
    console.log(`제목: ${article.title}`);
    console.log(`본문: ${article.chars}자 (전체 ${article.totalChars}자, 잘림 ${article.truncated})`);
    console.log(`--- 앞 ---\n${article.text.slice(0, 700)}\n--- 뒤 ---\n${article.text.slice(-500)}`);
  }

  if (outPath) {
    const started = Date.now();
    await command(mode === "analysis" ? "analyze-page" : "summarize-page", url.split("#")[0]);
    const ROOT = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
    await waitFor("패널", () => page.eval(`!!${ROOT}`), 15000);
    await waitFor(
      "답",
      () => page.eval(`(() => { const a = ${ROOT}.querySelector('.answer'); return !!a && a.dataset.state !== 'streaming' || !!${ROOT}.querySelector('.empty'); })()`),
      300000,
    );
    if (question) {
      // 이어 묻기: 질문을 넣고 둘째 답이 끝날 때까지 기다린다.
      await page.eval(`(() => { const root = ${ROOT}; const t = root.querySelector('textarea'); t.value = ${JSON.stringify(question)}; t.dispatchEvent(new Event('input', { bubbles: true })); root.querySelector('.ask button').click(); })()`);
      await waitFor(
        "이어 묻기 답",
        () => page.eval(`(() => { const all = [...${ROOT}.querySelectorAll('.answer')]; return all.length === 2 && all.every((a) => a.dataset.state !== 'streaming'); })()`),
        300000,
      );
    }
    console.log(`--- 패널 (${((Date.now() - started) / 1000).toFixed(1)}초) ---`);
    console.log(await page.eval(`${ROOT}.querySelector('.scroll').innerText`));
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, page.session);
    writeFileSync(outPath, Buffer.from(data, "base64"));
    console.log(`저장: ${outPath}`);
  }
} finally {
  await browser.close();
}
