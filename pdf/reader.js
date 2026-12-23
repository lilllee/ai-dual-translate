import { CONFIG } from "../lib/config.js";
import { currentPdfUrl, pdfRequestKey } from "../lib/pdf-tab.js";
import { readTabBlob } from "./blob.js";
import { extractPdf } from "./extract.js";

const { t, localize } = globalThis.__dualtrI18n;
localize(document);
const params = new URLSearchParams(location.search);
const tabId = Number(params.get("tab"));
const key = pdfRequestKey(tabId);
const status = document.querySelector("#status");
const request = (await chrome.storage.session.get(key))[key];
let active = true;
let task;
const controller = new AbortController();

function show(message) {
  status.textContent = message;
}

function invalidate() {
  if (!active) return;
  active = false;
  controller.abort();
  task?.destroy();
  task = null;
  globalThis.__dualtrPdfPanel.reset();
  document.querySelector("main").hidden = false;
  show(t("pdfExpired"));
}

const withoutFragment = (url) => (url ?? "").split("#")[0];
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id === tabId && (change.status === "loading" || (change.url && withoutFragment(change.url) !== withoutFragment(request?.url)))) invalidate();
});
chrome.tabs.onRemoved.addListener((id) => { if (id === tabId) invalidate(); });

async function read(title, url) {
  show(t("pdfReading"));
  let loading;
  try {
    const pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
    const source = url.startsWith("blob:")
      ? { data: await readTabBlob(tabId, url, controller.signal) }
      : { url, withCredentials: true };
    if (!active) return;
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdfjs/pdf.worker.min.mjs");
    loading = task = pdfjs.getDocument({
      ...source,
      cMapUrl: chrome.runtime.getURL("vendor/pdfjs/cmaps/"),
      standardFontDataUrl: chrome.runtime.getURL("vendor/pdfjs/standard_fonts/"),
      useWasm: false,
      disableFontFace: true,
    });
    const doc = await loading.promise;
    const article = await extractPdf(doc, CONFIG.reader.maxChars);
    if (!active) return;
    if (!article.text) return show(t("pdfNoText"));
    const { info } = await doc.getMetadata().catch(() => ({}));
    if (!active) return;
    const pageInfo = t("pdfPages", { first: article.firstPage, last: article.lastPage, pages: article.pages });
    const emptyInfo = article.emptyPages ? t("pdfEmptyPages", { count: article.emptyPages }) : "";
    await globalThis.__dualtrPdfPanel.show({
      ...article, title: info?.Title || title || "PDF", url, pageUrl: url, pageInfo: [pageInfo, emptyInfo].filter(Boolean).join(" · "),
    }, request.mode, request.quote);
    if (active) document.querySelector("main").hidden = true;
  } catch (error) {
    if (active) show(error.name === "PasswordException" ? t("pdfPassword") : t("pdfFailed"));
  } finally {
    if (loading && task === loading) {
      task = null;
      await loading.destroy();
    }
  }
}

const tab = await chrome.tabs.get(tabId).catch(() => null);
const url = withoutFragment(tab?.url || await currentPdfUrl(tab));
if (!active || !tab || !request || request.request !== params.get("request") || url !== withoutFragment(request.url)) {
  invalidate();
} else if (url.startsWith("file:") && !(await chrome.extension.isAllowedFileSchemeAccess())) {
  show(t("pdfFileAccess"));
} else {
  const name = url.startsWith("blob:") ? "PDF" : new URL(url).pathname.split("/").pop();
  let title = name;
  try { title = decodeURIComponent(name); } catch { /* Keep literal percent signs in filenames. */ }
  await read(title, url);
}
