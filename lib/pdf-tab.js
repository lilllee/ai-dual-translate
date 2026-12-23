// Inspect only the top-level document. An embedded PDF in an article is not the article.
export async function currentPdfUrl(tab) {
  if (!tab?.id || (tab.url && !/^(https?|file|blob):/i.test(tab.url))) return null;
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => document.contentType === "application/pdf" ? location.href : "",
    });
    if (typeof frame?.result === "string") return /^(https?|file|blob):/i.test(frame.result) ? frame.result : null;
  } catch {
    // Some native viewers disallow scripts even in the outer document.
  }
  return tab.url && /\.pdf$/i.test(new URL(tab.url).pathname) ? tab.url : null;
}

export const pdfRequestKey = (tabId) => `pdf-reader-${tabId}`;

export async function openPdfReader(tabId, mode, url, quote = "") {
  const request = crypto.randomUUID();
  const path = `pdf/reader.html?tab=${tabId}&request=${request}`;
  // Queue the panel calls while the popup click / browser command still has user activation.
  const saved = chrome.storage.session.set({
    [pdfRequestKey(tabId)]: { request, mode, url, quote },
  });
  try {
    const configured = chrome.sidePanel.setOptions({ tabId, path, enabled: true });
    await Promise.all([saved, configured, chrome.sidePanel.open({ tabId })]);
  } catch {
    // Some browsers/configurations cannot open a sidebar from a keyboard command.
    await saved;
    await chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  }
  return true;
}
