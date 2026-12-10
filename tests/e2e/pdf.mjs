import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { launch, waitFor } from "./harness.mjs";

// A two-column page in logical reading order, a Korean page without a ToUnicode table,
// and an empty page. The Korean font exercises the bundled Adobe CMaps.
function samplePdf(blank = false, padding = 0) {
  const stream = (text) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>",
    ...[6, 7, 8].map((n) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 9 0 R /F2 10 0 R >> >> /Contents ${n} 0 R >>`),
    stream(blank ? "" : "BT /F1 12 Tf 30 720 Td (Left column) Tj 300 0 Td (Right column) Tj ET"),
    stream(blank ? "" : "BT /F2 12 Tf 30 720 Td <D55CAE00> Tj ET"),
    stream(" ".repeat(padding)),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /HYGoThic-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [11 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYGoThic-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const startxref = body.length;
  return body + `xref\n0 ${offsets.length}\n0000000000 65535 f \n` +
    offsets.slice(1).map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`;
}

const requests = [];
const server = createServer(async (req, res) => {
  if (["/document", "/scan.pdf", "/blob-document"].includes(req.url.split("?")[0])) {
    if (req.url === "/document" && req.headers["sec-fetch-mode"] !== "navigate" && req.headers.cookie !== "signedIn=yes") {
      res.writeHead(401);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/pdf", "Set-Cookie": "signedIn=yes; HttpOnly; Path=/", "Cache-Control": "no-store" });
    return res.end(samplePdf(req.url === "/scan.pdf", req.url === "/blob-document" ? 1100000 : 0));
  }
  if (req.url === "/v1/chat/completions") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks)));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    return res.end('data: {"choices":[{"delta":{"content":"PDF answer"}}]}\n\ndata: [DONE]\n\n');
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end('{"data":[{"id":"pdf-test"}]}');
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const localFile = join(tmpdir(), `dualtr-test-${randomUUID()}.pdf`);
await writeFile(localFile, samplePdf());
try {
  browser = await launch({ lang: "en-US", keepPage: (url) => url.includes("/pdf/reader.html?") });
  const { cdp, worker } = browser;
  const settings = { servers: [{ id: "test", name: "Test", baseUrl: origin + "/v1", models: ["pdf-test"] }], selected: { serverId: "test", model: "pdf-test" } };
  await cdp.evaluate(worker, `chrome.storage.local.set({ settings: ${JSON.stringify(settings)} })`);

  async function openPdf(url, button) {
    const original = await browser.openPage(url);
    await original.front();
    const tabId = await cdp.evaluate(worker, "chrome.tabs.query({active:true,currentWindow:true}).then(([tab]) => tab.id)");
    const popup = await browser.openPage(browser.popupUrl(tabId));
    await waitFor("popup ready", () => popup.eval("!!document.querySelector('.server')"));
    assert.equal(await popup.eval("document.querySelector('#analysis').textContent"), "Analyze this PDF");
    assert.equal(await popup.eval("document.querySelector('#pdf-file')"), null);
    await original.front();
    await cdp.send("Runtime.evaluate", { expression: `document.getElementById('${button}').click()`, userGesture: true }, popup.session);
    const target = await waitFor("PDF reader target", async () =>
      (await cdp.send("Target.getTargets")).targetInfos.find((item) => item.url.startsWith(browser.extensionUrl(`pdf/reader.html?tab=${tabId}&`))), 12000);
    const contexts = await waitFor("reader context", async () => {
      const list = await cdp.evaluate(worker, `chrome.runtime.getContexts({documentUrls:[${JSON.stringify(target.url)}]})`);
      return list.length && list;
    });
    assert.ok(contexts.some((context) => context.contextType === "SIDE_PANEL"), "reader context: " + contexts.map(({ contextType }) => contextType));
    console.log(browser.product, "PDF side panel", new URL(url).protocol, button);
    const session = await cdp.attach(target.targetId);
    return (expr) => cdp.evaluate(session, expr);
  }

  const panel = "document.querySelector('.dualtr-panel-host')?.shadowRoot";
  const read = await openPdf(origin + "/document", "analysis");
  async function waitAnswer(evaluate) {
    await waitFor("model answer", async () => {
      const status = await evaluate("!document.querySelector('main')?.hidden && document.querySelector('#status')?.textContent");
      if (status && status !== "Reading PDF text…") throw Error(status);
      return evaluate(`${panel}?.querySelector('.answer[data-state=done]')?.textContent.includes('PDF answer')`);
    }, 15000);
  }
  await waitAnswer(read);
  const prompt = requests[0].messages[1].content;
  assert.match(prompt, /Left column[\s\S]*Right column[\s\S]*한글/);
  assert.match(prompt, /Analyze the article/);
  assert.match(await read(`${panel}.querySelector('.meta').textContent`), /1–2.*3/);
  await read(`${panel}.querySelector('[data-mode=summary]').click()`);
  await waitAnswer(read);
  assert.match(requests.at(-1).messages[1].content, /Summarize the article/);
  const count = requests.length;
  const scan = await openPdf(origin + "/scan.pdf", "summary");
  await waitFor("OCR guidance", () => scan("document.querySelector('#status')?.textContent.includes('OCR')"), 10000);
  assert.equal(requests.length, count);
  assert.equal(await scan("document.querySelector('input[type=file]')"), null);
  const tabId = await browser.tabIdOf(origin + "/scan.pdf");
  await cdp.evaluate(worker, `chrome.tabs.update(${tabId}, {url: ${JSON.stringify(origin + "/next")}}).then(() => true)`);
  await waitFor("expired reader", () => scan("document.querySelector('#status')?.textContent.includes('source tab changed')"));
  const local = await openPdf(pathToFileURL(localFile).href, "summary");
  await waitAnswer(local);
  assert.match(requests.at(-1).messages[1].content, /dualtr-test-[\w-]+\.pdf/);
  const creator = await browser.openPage(origin + "/home");
  const blobUrl = await creator.eval("fetch('/blob-document').then(r => r.blob()).then(b => URL.createObjectURL(b))");
  const blobReader = await openPdf(blobUrl, "analysis");
  await waitAnswer(blobReader);
  assert.match(requests.at(-1).messages[1].content, /Title: PDF[\s\S]*Left column[\s\S]*한글/);
  const shortcutPage = await browser.openPage(origin + "/document?shortcut");
  await shortcutPage.front();
  const shortcutTab = await browser.command("summarize-page", origin + "/document?shortcut");
  const target = await waitFor("reader from keyboard command", async () =>
    (await cdp.send("Target.getTargets")).targetInfos.find((item) => item.url.startsWith(browser.extensionUrl(`pdf/reader.html?tab=${shortcutTab}&`))), 12000);
  const session = await cdp.attach(target.targetId);
  await waitAnswer((expr) => cdp.evaluate(session, expr));
  console.log("Current authenticated, local and blob PDFs, scan guidance and keyboard command passed.");
} finally {
  await browser?.close();
  await unlink(localFile);
  server.close();
}
