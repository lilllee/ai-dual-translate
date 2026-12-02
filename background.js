// service worker: 탭의 번역을 켜고 끄고, 번역 요청을 대신 보낸다.
// (페이지의 CORS/CSP를 피하려고 fetch는 여기서 한다.)
// 켜기·끄기·멈춤·재개는 탭의 모든 프레임에 함께 알린다.
// 아이콘을 누르면 팝업(popup/)이 뜬다: 거기서 켜고 끄고, 번역에 쓸 모델을 고른다. 단축키는 팝업 없이 바로 켜고 끈다.
import { CONFIG } from "./lib/config.js";
import { translateTexts } from "./lib/ai-client.js";
import { loadSettings, resolveService } from "./lib/settings.js";

const CONTENT_FILES = ["content/rules.js", "content/rich.js", "content/content.js"];
const CONTENT_CSS = "content/inject.css";

// Shadow DOM 안에는 페이지 스타일시트가 닿지 않아 content script 가 직접 넣어야 한다 → 내용을 건네준다.
const cssText = fetch(chrome.runtime.getURL(CONTENT_CSS)).then((res) => res.text());

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-translation" && tab?.id) toggleTab(tab.id);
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
  broadcast(tabId, { type: "dualtr:set", active });
  setBadge(tabId, { active, paused: false });
  return { available: true, active, paused: false };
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

// 팝업에서 고른 서버·모델로 번역한다. 고를 때마다 저장소가 바뀌므로 요청마다 읽는다.
async function translate(texts) {
  const service = resolveService(await loadSettings());
  return translateTexts(texts, { service, targetLanguage: CONFIG.targetLanguage });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  switch (message?.type) {
    case "dualtr:getConfig":
      cssText.then((css) =>
        sendResponse({ targetLanguage: CONFIG.targetLanguage, batch: CONFIG.batch, rules: CONFIG.rules, css }),
      );
      return true; // 비동기 응답

    case "dualtr:translate":
      translate(message.texts).then(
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

    case "dualtr:popupState":
      tabState(message.tabId).then((state) => sendResponse({ available: true, active: false, paused: false, ...state }));
      return true;

    case "dualtr:toggleTab":
      toggleTab(message.tabId).then(sendResponse);
      return true;

    case "dualtr:modelChanged": // 서버 오류로 멈춰 있던 탭이면, 새로 고른 모델로 이어서 번역한다
      tabState(message.tabId).then((state) => {
        if (!state?.active || !state.paused) return;
        broadcast(message.tabId, { type: "dualtr:resume" });
        setBadge(message.tabId, { active: true, paused: false });
      });
      break;
  }
});

// 탭의 모든 프레임에 보낸다. 받는 쪽은 응답하지 않으므로 "응답 없음" 오류는 무시한다.
function broadcast(tabId, message) {
  chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

function setBadge(tabId, { active, paused }) {
  const text = !active ? "" : paused ? "!" : "ON";
  chrome.action.setBadgeText({ tabId, text });
  if (text) chrome.action.setBadgeBackgroundColor({ tabId, color: paused ? "#c2410c" : "#2563eb" });
}
