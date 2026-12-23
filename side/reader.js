// 웹 글을 브라우저의 사이드 패널에서 읽는다 (설정의 읽기 패널 위치). 탭마다 하나씩 열린다.
import { sideRequestKey } from "../lib/side-tab.js";

const tabId = Number(new URLSearchParams(location.search).get("tab"));
const key = sideRequestKey(tabId);
const panel = globalThis.__dualtrSidePanel;
const pageOf = (tab) => ({ tabId, url: tab.url ?? "", title: tab.title ?? "" });

// 부탁받은 일(lib/side-tab.js)을 꺼내서 한다. 열리는 동안 온 것과 겹치지 않게 한 줄로 세운다.
let queue = Promise.resolve();
const next = (fallback) =>
  (queue = queue.then(async () => {
    const request = (await chrome.storage.session.get(key))[key] ?? fallback;
    if (!request) return;
    await chrome.storage.session.remove(key);
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab) await panel.open(pageOf(tab), request.mode, request.quote);
  }));

chrome.storage.session.onChanged.addListener((changes) => {
  if (changes[key]?.newValue) void next();
});

// 다른 글로 넘어가도 저절로 읽지 않는다. 보던 답은 두고, 넘어갔다는 것만 알린다.
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (id === tabId && (change.url || change.title)) panel.moved(pageOf(tab));
});

// 부탁받은 것 없이 열렸으면(브라우저가 패널을 되살렸을 때) 모델에게 저절로 보내지 않는 묻기 탭으로 둔다.
void next({ mode: "ask" });
