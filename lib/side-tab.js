// 웹 글의 읽기 패널을 브라우저의 사이드 패널에 연다 (설정에서 고른 때만). PDF 는 lib/pdf-tab.js.
export const sideRequestKey = (tabId) => `side-reader-${tabId}`;

// 열었으면 true, 브라우저가 열어 주지 않으면 false (사이드 패널은 사용자가 누른 직후에만 열린다).
// 무엇을 읽을지는 storage 에 적어 둔다. 이미 열려 있는 패널도 그것을 보고 이어서 하므로, 하던 대화가 사라지지 않는다.
export async function openSideReader(tabId, mode, quote = "") {
  const key = sideRequestKey(tabId);
  const path = `side/reader.html?tab=${tabId}`;
  try {
    // 기다리면 누른 것으로 쳐 주지 않을 수 있어 한꺼번에 부른다
    await Promise.all([
      chrome.storage.session.set({ [key]: { mode, quote } }),
      chrome.sidePanel.setOptions({ tabId, path, enabled: true }),
      chrome.sidePanel.open({ tabId }),
    ]);
    return true;
  } catch {
    const open = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"], documentUrls: [chrome.runtime.getURL(path)] }).catch(() => []);
    if (open.length > 0) return true;
    await chrome.storage.session.remove(key);
    return false;
  }
}
