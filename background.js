// service worker: 탭의 번역을 켜고 끄고, 번역 요청을 대신 보낸다.
// (페이지의 CORS/CSP를 피하려고 fetch는 여기서 한다.)
// 켜기·끄기·멈춤·재개는 탭의 모든 프레임에 함께 알린다.
// 아이콘을 누르면 팝업(popup/)이 뜬다: 거기서 켜고 끄고, 번역 모델과 분석 모델을 고른다. 단축키는 팝업 없이 바로 켜고 끈다.
import { CONFIG } from "./lib/config.js";
import { currentPdfUrl, openPdfReader, pdfRequestKey } from "./lib/pdf-tab.js";
import { openSideReader } from "./lib/side-tab.js";
import { chat, translateTexts } from "./lib/ai-client.js";
import { PREFIXES, askKey, createCache, readKey, translateWithCache, translationKey } from "./lib/cache.js";
import { termsIn } from "./lib/glossary.js";
import { createLimiter } from "./lib/limiter.js";
import { repairStray } from "./lib/stray.js";
import { renderMarkdown } from "./lib/render.js";
import { buildCompareMessages, buildKeywordMessages, buildNotesMessages, buildReadMessages } from "./lib/prompts.js";
import { findLinks, findSaved, getVaultHandle, permissionOf, readNotes, saveArticleNote } from "./lib/vault.js";
import { batchFor, loadSettings, resolveReadService, resolveService, siteOf, targetLanguageOf } from "./lib/settings.js";
import "./content/i18n.js"; // 화면 문구
import "./content/article.js"; // pickFrame (여러 프레임의 본문 중 고르기)

const { pickFrame } = globalThis.__dualtrArticle;
const { t } = globalThis.__dualtrI18n;

const CONTENT_FILES = [
  "content/i18n.js",
  "content/rules.js",
  "content/rich.js",
  "content/article.js",
  "content/content.js",
  "content/notes.js",
  "content/panel.js",
];
const CONTENT_CSS = "content/inject.css";
const READ_MENUS = { "dualtr-summary": "summary", "dualtr-analysis": "analysis", "dualtr-insight": "insight" };
const LINK_MENUS = { "dualtr-link-summary": "summary", "dualtr-link-analysis": "analysis", "dualtr-link-insight": "insight" };
const WEB_PAGES = ["*://*/*"]; // http 와 https
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 번역문·요약을 브라우저가 켜져 있는 동안 기억한다 (메모리에만: 브라우저를 닫으면 사라진다).
const cache = createCache(chrome.storage.session);

// 번역 요청은 서버마다 정한 수까지만 함께 보낸다 (탭과 프레임을 모두 합쳐서). 보고 있는 탭이 먼저다.
// 요약과 묻기는 세지 않는다: 눌러 놓고 기다리는 것이라 번역 뒤에 줄을 세우지 않는다.
const limiter = createLimiter();
const frontTabs = new Map(); // 창 → 그 창에서 보고 있는 탭
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => frontTabs.set(windowId, tabId));
chrome.windows.onRemoved.addListener((windowId) => frontTabs.delete(windowId));

// Shadow DOM 안에는 페이지 스타일시트가 닿지 않아 content script 가 직접 넣어야 한다 → 내용을 건네준다.
const cssText = fetch(chrome.runtime.getURL(CONTENT_CSS)).then((res) => res.text());
const panelCssText = fetch(chrome.runtime.getURL("content/panel.css")).then((res) => res.text());

chrome.commands.onCommand.addListener((command, tab) => {
  if (!tab?.id) return;
  if (command === "toggle-translation") void toggleTab(tab.id);
  else if (command === "summarize-page") void readTab(tab, "summary");
  else if (command === "analyze-page") void readTab(tab, "analysis");
  else if (command === "insight-page") void readTab(tab, "insight");
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  // 페이지에서 오른쪽 클릭 → 이 글 요약 / 분석 / 인사이트. 링크 위에서는 그 링크의 글을 읽는다.
  chrome.contextMenus.removeAll(() => {
    const add = (id, title, contexts, more = {}) => chrome.contextMenus.create({ id, title, contexts, ...more });
    add("dualtr-one", t("actOne"), ["page", "selection", "link"]);
    add("dualtr-summary", t("actSummary"), ["page", "selection"]);
    add("dualtr-analysis", t("actAnalysis"), ["page", "selection"]);
    add("dualtr-insight", t("actInsight"), ["page", "selection"]);
    add("dualtr-ask", t("actAskSelection"), ["selection"]);
    add("dualtr-link-summary", t("actLinkSummary"), ["link"], { targetUrlPatterns: WEB_PAGES });
    add("dualtr-link-analysis", t("actLinkAnalysis"), ["link"], { targetUrlPatterns: WEB_PAGES });
    add("dualtr-link-insight", t("actLinkInsight"), ["link"], { targetUrlPatterns: WEB_PAGES });
  });
  // 처음 설치했을 때: 모델 서버를 정해야 쓸 수 있으므로 설정 화면을 안내와 함께 연다.
  if (reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html?welcome=1") });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === "dualtr-one") void translateOne(tab.id, info.frameId ?? 0);
  else if (READ_MENUS[info.menuItemId]) void readTab(tab, READ_MENUS[info.menuItemId]);
  else if (info.menuItemId === "dualtr-ask") void readTab(tab, "ask", String(info.selectionText ?? "").trim().slice(0, CONFIG.reader.maxQuoteChars));
  else if (LINK_MENUS[info.menuItemId]) void readLink(info.linkUrl, LINK_MENUS[info.menuItemId], tab);
});

// quote: 그 글에서 선택한 부분 (선택한 부분을 물을 때만)
async function readTab(tab, mode, quote = "") {
  // 사이드 패널은 누른 직후에만 열 수 있으므로 기다리는 일은 한꺼번에 한다.
  const [url, settings] = await Promise.all([currentPdfUrl(tab), loadSettings().catch(() => null)]);
  if (url) return openPdfReader(tab.id, mode, url, quote);
  if (settings?.panelPlace === "side" && (await openSideReader(tab.id, mode, quote))) return true;
  return openReader(tab.id, mode, quote);
}

// 링크의 글: 바로 옆 새 탭에 열고, 읽을 수 있게 되면 그 탭에 패널을 띄운다.
// 주소를 직접 받아 읽지 않는 까닭: 로그인한 채로 보는 글과 스크립트가 채우는 글은 탭에 띄워야 읽힌다.
async function readLink(url, mode, from) {
  if (!/^https?:\/\//i.test(url ?? "")) return;
  const { id } = await chrome.tabs.create({ url, active: true, index: from.index + 1, windowId: from.windowId, openerTabId: from.id });
  const tab = await pageReady(id);
  if (tab) await readTab(tab, mode);
}

// 새로 연 탭의 글을 읽을 수 있을 때까지 기다린다. 다 뜨기를 기다리지는 않는다: 그림과 광고까지 오래 걸리는 페이지가 있다.
// 주소가 두 번 이어서 같아야 한다: 중간에 다른 주소로 넘겨 주는 링크(단축 주소)가 있다. 그 사이에 닫혔으면 null.
async function pageReady(tabId, { timeoutMs = 20000 } = {}) {
  const until = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return null;
    const arrived = !tab.pendingUrl && !!tab.url && tab.url !== "about:blank";
    const ready = arrived && (tab.status === "complete" || !!(await tabState(tabId)));
    if ((ready && last === tab.url) || Date.now() > until) return tab;
    last = ready ? tab.url : null;
    await sleep(300);
  }
}

// 소개 글의 원래 글을 읽는다: 뒤쪽 탭에 잠깐 열어 본문을 뽑고 닫는다 (로그인한 채로 보는 글도 읽힌다). 못 읽으면 null.
async function readOriginal(url, from) {
  if (!/^https?:\/\//i.test(url ?? "") || !from) return null;
  const { id } = await chrome.tabs.create({ url, active: false, index: from.index + 1, windowId: from.windowId, openerTabId: from.id });
  try {
    const tab = await pageReady(id);
    if (!tab || (await currentPdfUrl(tab))) return null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await sleep(800); // 글이 조금 늦게 뜨는 페이지
      const found = await extractArticle(id);
      if (found?.text && found.chars >= CONFIG.reader.minChars) return found;
    }
    return null;
  } catch {
    return null;
  } finally {
    // 그 사이에 사용자가 그 탭으로 옮겨 갔으면 읽고 있는 것이므로 닫지 않는다.
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab && !tab.active) await chrome.tabs.remove(id).catch(() => {});
  }
}

chrome.tabs.onRemoved.addListener((id) => {
  limiter.drop(id);
  chrome.storage.session.remove([pdfRequestKey(id), turnedOffKey(id)]);
});

// 맨 위 프레임에 지금 상태를 묻는다. content script 가 없으면 null.
async function tabState(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: "dualtr:getState" }, { frameId: 0 });
  } catch {
    return null;
  }
}

// 켜져 있으면 끄고, 꺼져 있으면 켠다. 바뀐 상태를 돌려준다.
async function toggleTab(tabId) {
  let state = await tabState(tabId);
  if (!state) {
    // 확장을 설치·새로고침하기 전에 열려 있던 탭에는 content script가 없다 → 넣는다.
    if (!(await inject(tabId))) return { available: false, active: false, paused: false }; // chrome:// 페이지, 웹 스토어 등
    state = { active: false };
  }
  const active = !state.active;
  if (!active) limiter.drop(tabId);
  const site = active ? null : siteOf((await chrome.tabs.get(tabId).catch(() => null))?.url);
  if (site) await chrome.storage.session.set({ [turnedOffKey(tabId)]: site });
  else await chrome.storage.session.remove(turnedOffKey(tabId));
  broadcast(tabId, { type: "dualtr:set", active });
  setBadge(tabId, { active, paused: false });
  return { available: true, active, paused: false };
}

// 우클릭한 문단 하나만 번역한다. 어느 문단인지는 그 프레임의 content script 가 기억하고 있다.
async function translateOne(tabId, frameId) {
  const ask = () => chrome.tabs.sendMessage(tabId, { type: "dualtr:one" }, { frameId });
  try {
    await ask();
  } catch {
    // content script 가 없던 탭: 넣어도 어디를 눌렀는지는 모르므로, 다시 눌러 달라는 안내가 뜬다
    if (await inject(tabId)) await ask().catch(() => {});
  }
}

// 이 탭에서 사용자가 번역을 끈 사이트. 그 사이트에 있는 동안은 다음 글에서도 저절로 켜지 않는다.
const turnedOffKey = (tabId) => `turned-off-${tabId}`;

// 새 글이 뜬 탭: 늘 번역하기로 한 사이트면 켠다.
async function autoTranslate(tab) {
  const site = siteOf(tab?.url);
  const key = turnedOffKey(tab.id);
  const [{ [key]: turnedOff }, settings] = await Promise.all([chrome.storage.session.get(key), loadSettings()]);
  if (turnedOff && turnedOff === site) return;
  if (turnedOff) await chrome.storage.session.remove(key); // 다른 사이트로 갔다: 돌아오면 다시 켠다
  if (!site || !settings.autoSites.includes(site)) return;
  broadcast(tab.id, { type: "dualtr:set", active: true });
  setBadge(tab.id, { active: true, paused: false });
}

async function inject(tabId) {
  for (const target of [{ tabId, allFrames: true }, { tabId }]) {
    try {
      await chrome.scripting.insertCSS({ target, files: [CONTENT_CSS] });
      await chrome.scripting.executeScript({ target, files: CONTENT_FILES });
      return true;
    } catch {
      // 일부 프레임에 넣지 못하면 맨 위 프레임만으로 다시 시도한다.
    }
  }
  return false;
}

// ---------- 읽기 패널 (지금 보는 글 요약 · 분석) ----------

// 맨 위 프레임의 패널을 연다. content script 가 없는 탭이면 넣고 다시 연다. 열었으면 true.
async function openReader(tabId, mode, quote = "") {
  const ask = () => chrome.tabs.sendMessage(tabId, { type: "dualtr:read", mode, quote }, { frameId: 0 });
  try {
    if ((await ask())?.ok) return true;
  } catch {
    // content script 가 없다
  }
  if (!(await inject(tabId))) return false;
  try {
    return !!(await ask())?.ok;
  } catch {
    return false;
  }
}

// 탭의 모든 프레임에서 본문을 뽑아 하나를 고른다 (본문이 iframe 안에 있는 블로그가 있다).
async function extractArticle(tabId) {
  const run = (target) =>
    chrome.scripting.executeScript({
      target,
      func: (options) => globalThis.__dualtrArticle?.extract(document, options) ?? null,
      args: [{ maxChars: CONFIG.reader.maxChars }],
    });
  let results;
  try {
    results = await run({ tabId, allFrames: true });
  } catch {
    try {
      results = await run({ tabId }); // 일부 프레임에 들어갈 수 없으면 맨 위 프레임만
    } catch {
      return null;
    }
  }
  return pickFrame(results.map(({ frameId, result }) => ({ frameId, article: result })))?.article ?? null;
}

// 인용이 있는 자리를 화면에 보인다. 본문이 iframe 안에 있을 수 있어 모든 프레임에서 찾는다. 찾았으면 true.
async function showQuote(tabId, quote) {
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (text) => globalThis.__dualtrArticle?.showQuote(text) ?? false,
    args: [String(quote ?? "")],
  });
  return results.some(({ result }) => result === true);
}

// 패널이 연결(port)을 열고 { type: "start", mode, article, thread } 를 보내면 답을 쓰는 대로 흘려보낸다.
// 패널이 연결을 끊으면(닫기·중지) 요청도 그만둔다.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "dualtr:read") return;
  const controller = new AbortController();
  let open = true;
  port.onDisconnect.addListener(() => {
    open = false;
    controller.abort();
  });
  const post = (message) => {
    if (open) port.postMessage(message);
  };

  port.onMessage.addListener(async (request) => {
    if (request?.type !== "start") return;
    try {
      // 요약·분석·인사이트·이어 묻기는 분석 모델로 묻는다 (문단 번역에 쓰는 번역 모델과 따로 고른다).
      // 요청마다 설정을 읽으므로, 대화 도중에 분석 모델을 바꾸면 이어 묻는 질문부터 새 모델이 답한다.
      const settings = await loadSettings();
      const service = { ...resolveReadService(settings), requestTimeoutMs: CONFIG.reader.requestTimeoutMs };
      const language = targetLanguageOf(settings);
      post({ type: "model", model: service.model, language: language.code }); // 답을 어느 언어로 쓰는지도 알려 준다 (줄바꿈·글꼴)
      // 글의 첫 답(요약·분석)은 기억해 둔다: 같은 글을 다시 열면 모델에 묻지 않고 바로 보여 준다.
      // 이어 묻는 질문의 답은 기억하지 않는다. '다시 만들기'(fresh)는 기억을 쓰지 않고 새로 받아 덮어쓴다.
      const { article, thread = [] } = request;
      const terms = article ? termsIn(settings.glossary, [article.title, article.text, ...thread.map((said) => said.content)].join("\n")) : [];
      const key = thread.length ? null : await readKey(service, language, request, terms);
      if (key && !request.fresh) {
        const [saved] = await cache.getMany([key]);
        if (typeof saved === "string" && saved.trim()) {
          post({ type: "delta", text: saved });
          post({ type: "done", cached: true });
          return;
        }
      }
      const messages = request.mode === "notes" ? await messagesFromNotes(request, settings, language, post) : buildReadMessages(request, language.name, { terms });
      const answer = await chat(messages, service, {
        signal: controller.signal,
        onDelta: (text) => post({ type: "delta", text }),
      });
      if (!answer.trim()) {
        post({ type: "error", code: "BAD_RESPONSE", message: t("errEmptyAnswer") });
        return;
      }
      // 답에 다른 나라 말이 섞였으면 그 줄만 고쳐 받는다. 받은 글(질문에 붙은 것까지)에 있는 말은 그대로 둔다.
      const content = await repairStray(answer, {
        source: [...messages.filter(({ role }) => role === "user").map((said) => said.content), ...terms.map(({ to }) => to)].join("\n"),
        language,
        ask: (correction) => chat(correction, { ...service, requestTimeoutMs: CONFIG.reader.keywordTimeoutMs }, { signal: controller.signal }),
      });
      if (content !== answer) post({ type: "replace", text: content });
      if (key) await cache.setMany([[key, content]]);
      post({ type: "done" });
    } catch (err) {
      post({ type: "error", code: err.code || "UNKNOWN", message: err.message || String(err) });
    }
  });
});

// 전에 읽은 글에 묻기: 물을 때마다 폴더의 노트를 새로 읽는다. 어떤 노트를 읽었는지 패널에 먼저 알려 준다 (답이 든 번호를 글로 잇는다).
async function messagesFromNotes({ thread }, settings, language, post) {
  const fail = (code, message) => Object.assign(new Error(message), { code });
  const root = await getVaultHandle();
  if (!root) throw fail("NO_FOLDER", t("noteNoFolder"));
  if ((await permissionOf(root)) !== "granted") throw fail("NEEDS_PERMISSION", t("noteNeedsPermission"));
  const { notes, total } = await readNotes({ root, folder: settings.notesFolder, maxChars: CONFIG.reader.maxChars });
  if (notes.length === 0) throw fail("NO_NOTES", t("notesEmpty"));
  post({ type: "notes", notes: notes.map(({ title, date, url }) => ({ title, date, url })), total });
  return buildNotesMessages({ notes, thread }, language.name);
}

// 팝업에서 고른 번역 모델(서버·모델), 설정 화면에서 고른 언어로 번역한다. 고를 때마다 저장소가 바뀌므로 요청마다 읽는다.
// 기억하고 있는 문단은 서버에 다시 묻지 않는다 (새로고침, 같은 글을 다시 열 때).
// title: 그 페이지의 제목. 번역의 문맥으로만 쓰인다.
async function translate(texts, { title, tab } = {}) {
  const settings = await loadSettings();
  const service = resolveService(settings);
  const targetLanguage = targetLanguageOf(settings);
  if (tab?.active) frontTabs.set(tab.windowId, tab.id); // service worker 가 다시 뜨면 onActivated 로 들은 것이 없다
  const turn = { limit: batchFor(settings).maxConcurrentRequests, owner: tab?.id, isFront: () => frontTabs.get(tab?.windowId) === tab?.id };
  return translateWithCache(texts, {
    cache,
    keyOf: (text) => translationKey(service, targetLanguage, text, termsIn(settings.glossary, text)),
    translate: (missing) => limiter.run(service.apiUrl, turn, () => translateTexts(missing, { service, targetLanguage, title, terms: termsIn(settings.glossary, missing.join("\n")) })),
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab ? sender.tab.id : message?.tabId; // 사이드 패널에서 온 것은 어느 탭의 글인지 적혀 있다
  switch (message?.type) {
    case "dualtr:getConfig":
      Promise.all([cssText, panelCssText, loadSettings()])
        .then(([css, panelCss, settings]) =>
          sendResponse({
            targetLanguage: targetLanguageOf(settings),
            batch: batchFor(settings),
            rules: CONFIG.rules,
            reader: CONFIG.reader,
            css,
            panelCss,
          }),
        )
        .catch(() => sendResponse(null)); // 설정을 읽지 못했다: 기다리는 페이지가 멈춰 있지 않게 알린다 (그 프레임은 켜지 않는다)
      return true; // 비동기 응답

    case "dualtr:extractArticle": // 읽기 패널이 본문을 달라고 한다
      if (!tabId) break;
      // 사이드 패널에서 읽을 때: 확장을 새로고침하기 전에 열려 있던 탭에는 본문을 뽑는 스크립트가 없다
      (sender.tab ? Promise.resolve() : tabState(tabId).then((state) => state || inject(tabId)))
        .then(() => extractArticle(tabId))
        .then(sendResponse, () => sendResponse(null));
      return true;

    case "dualtr:readOriginal": // 소개 글의 패널에서 '원래 글까지 읽기'
      chrome.tabs.get(tabId).then((tab) => readOriginal(message.url, tab)).then(sendResponse, () => sendResponse(null));
      return true;

    case "dualtr:translate":
      translate(message.texts, { title: message.title, tab: sender.tab }).then(
        (translations) => sendResponse({ ok: true, translations }),
        (err) =>
          sendResponse({
            ok: false,
            error: { code: err.code || "UNKNOWN", message: err.message || String(err) },
          }),
      );
      return true; // 비동기 응답

    case "dualtr:failed": // 어느 프레임에서 서버 오류 → 탭 전체를 멈춘다
      if (!tabId) break;
      limiter.drop(tabId);
      broadcast(tabId, { type: "dualtr:pause", message: message.message });
      setBadge(tabId, { active: true, paused: true });
      break;

    case "dualtr:retry": // 안내의 '다시 시도'
      if (!tabId) break;
      broadcast(tabId, { type: "dualtr:resume" });
      setBadge(tabId, { active: true, paused: false });
      break;

    case "dualtr:frameLoaded": // 켜진 탭에 하위 프레임이 새로 떴다 → 그 프레임도 켠다
      if (tabId) broadcast(tabId, { type: "dualtr:set", active: true });
      break;

    // ----- 팝업에서 오는 것 (어느 탭인지 message.tabId 로 알려 준다) -----

    case "dualtr:ready": // 맨 위 프레임에 새 글이 떴다
      if (sender.tab) autoTranslate(sender.tab).catch(() => {});
      break;

    case "dualtr:popupState":
      void tabState(message.tabId).then((state) => sendResponse({ available: true, active: false, paused: false, ...state }));
      return true;

    case "dualtr:toggleTab":
      toggleTab(message.tabId).then(sendResponse, () => sendResponse({ available: false, active: false, paused: false })); // 그 사이에 탭이 닫혔다
      return true;

    case "dualtr:redo": // 팝업의 '다시 번역': 기억한 번역을 버리고 이 탭을 처음부터 다시 번역한다
      cache
        .clear(PREFIXES.translation)
        .then(() => {
          limiter.drop(message.tabId);
          broadcast(message.tabId, { type: "dualtr:redo" });
          setBadge(message.tabId, { active: true, paused: false });
          sendResponse({ ok: true });
        })
        .catch(() => sendResponse({ ok: false })); // 팝업이 답을 기다리며 멈춰 있지 않게 한다
      return true;

    case "dualtr:renderMarkdown": // 읽기 패널이 답(Markdown)을 HTML 로 바꿔 달라고 한다
      sendResponse({ html: renderMarkdown(message.source, { incomplete: !!message.incomplete }) });
      break;

    case "dualtr:openReader":
      void openReader(message.tabId, message.mode).then(sendResponse);
      return true;

    case "dualtr:ping": // 패널이 남기거나 비교하는 동안 20초마다 보낸다. 받는 것만으로 service worker 가 깨어 있다
      break;

    case "dualtr:saveNote": // 읽기 패널의 'Obsidian에 남기기'
      void saveNote(message).then(sendResponse);
      return true;

    case "dualtr:compare": // 인사이트가 다 왔을 때: 전에 읽은 글과 비교
      compareNotes(message).then(sendResponse, () => sendResponse(null));
      return true;

    case "dualtr:showQuote": // 패널의 인용에서 '원문에서 보기'
      showQuote(tabId, message.quote).then(sendResponse, () => sendResponse(false));
      return true;

    case "dualtr:findSaved": // 패널을 열 때: 이미 남긴 글인지
      savedNoteOf(message).then(sendResponse, () => sendResponse(null));
      return true;

    case "dualtr:openOptions": // 패널(웹 페이지 안)에서는 설정 화면을 직접 열 수 없다
      chrome.runtime.openOptionsPage();
      break;

    case "dualtr:modelChanged": // 서버 오류로 멈춰 있던 탭이면, 새로 고른 모델로 이어서 번역한다
      void tabState(message.tabId).then((state) => {
        if (!state?.active || !state.paused) return;
        broadcast(message.tabId, { type: "dualtr:resume" });
        setBadge(message.tabId, { active: true, paused: false });
      });
      break;
  }
});

// 폴더를 고르지 않았거나 권한이 없으면 조용히 null (묻지도, 알리지도 않는다).
async function savedNoteOf({ url, source }) {
  const root = await getVaultHandle();
  if (!root || (await permissionOf(root)) !== "granted") return null;
  return findSaved({ root, folder: (await loadSettings()).notesFolder, url, source });
}

// 방금 만든 인사이트를 전에 남긴 글과 견준다 (lib/vault.js 의 findLinks). 설정에서 껐거나 폴더에 닿지 못하면 조용히 null.
async function compareNotes({ url, source, title, insight }) {
  const settings = await loadSettings();
  if (!settings.compareNotes) return null;
  const root = await getVaultHandle();
  if (!root || (await permissionOf(root)) !== "granted") return null;
  const service = resolveReadService(settings);
  const language = targetLanguageOf(settings);
  // 같은 글을 다시 열면 인사이트는 기억에서 나온다: 비교도 보낼 것이 그대로면 다시 묻지 않는다.
  const askOnce = async (messages, requestTimeoutMs, finish = (answer) => answer) => {
    const key = await askKey(service, messages);
    const [saved] = await cache.getMany([key]);
    if (typeof saved === "string") return saved;
    const answer = await finish(await chat(messages, { ...service, requestTimeoutMs }));
    if (answer.trim()) await cache.setMany([[key, answer]]);
    return answer;
  };
  return findLinks({
    root,
    folder: settings.notesFolder,
    url,
    source,
    askKeywords: (existing) => askOnce(buildKeywordMessages({ title, insight, existing }), CONFIG.reader.keywordTimeoutMs),
    askLinks: (notes) => {
      const messages = buildCompareMessages({ title, insight, notes }, language.name);
      const ask = (correction) => chat(correction, { ...service, requestTimeoutMs: CONFIG.reader.compareTimeoutMs });
      return askOnce(messages, CONFIG.reader.compareTimeoutMs, (answer) => repairStray(answer, { source: messages[1].content, language, ask }));
    },
  });
}

// 글 하나를 사용자가 고른 폴더에 노트로 남긴다: 폴더 훑기 → 키워드 묻기 → 쓰기 (lib/vault.js).
// 쓰는 곳이 여기(service worker)인 까닭: 폴더 권한은 확장의 것이라, 웹 페이지 안의 패널은 쓸 수 없다.
// keywords, links: 인사이트를 전에 읽은 글과 비교할 때 이미 받아 둔 것 (없으면 여기서 키워드를 묻는다)
async function saveNote({ url, article, insight, asked: pairs, memo, later, overwrite, keywords, links }) {
  try {
    const root = await getVaultHandle();
    if (!root) return { ok: false, code: "NO_FOLDER" };
    // 권한을 묻는 물음은 여기서 띄울 수 없다: 설정 화면에서 사용자가 눌러야 한다.
    if ((await permissionOf(root)) !== "granted") return { ok: false, code: "NEEDS_PERMISSION" };
    const settings = await loadSettings();
    const asked = Array.isArray(pairs) ? pairs : [];
    const material = insight || asked.map(({ question, answer }) => `${question}\n${answer}`).join("\n\n"); // 묻기만 하고 남길 때
    // 키워드는 그때 고른 분석 모델로 묻는다. 모델을 고르지 않았으면 여기서 던지고, 노트는 키워드 없이 남는다.
    const askKeywords = async (existing) =>
      keywords?.join(", ") ||
      chat(buildKeywordMessages({ title: article.title, insight: material, existing }), {
        ...resolveReadService(settings),
        requestTimeoutMs: CONFIG.reader.keywordTimeoutMs,
      });
    return await saveArticleNote({
      root,
      folder: settings.notesFolder,
      url,
      article,
      insight,
      asked,
      memo: typeof memo === "string" ? memo : "",
      later: !!later,
      languageName: targetLanguageOf(settings).name,
      overwrite: !!overwrite,
      links,
      askKeywords,
    });
  } catch (err) {
    return { ok: false, code: "WRITE_FAILED", message: err?.message ?? String(err) };
  }
}

// 탭의 모든 프레임에 보낸다. 받는 쪽은 응답하지 않으므로 "응답 없음" 오류는 무시한다.
function broadcast(tabId, message) {
  chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

function setBadge(tabId, { active, paused }) {
  const text = !active ? "" : paused ? "!" : "ON";
  chrome.action.setBadgeText({ tabId, text });
  if (text) chrome.action.setBadgeBackgroundColor({ tabId, color: paused ? "#c2410c" : "#2563eb" });
}
