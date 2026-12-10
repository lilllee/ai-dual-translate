// A blob URL belongs to its source document. Read it there, in chunks small enough
// for Chrome's JSON-serialized executeScript results.
export async function readTabBlob(tabId, url, signal) {
  let data;
  let offset = 0;
  do {
    signal.throwIfAborted();
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [url, offset, 1024 * 1024],
      func: async (expectedUrl, start, chunkSize) => {
        if (document.contentType !== "application/pdf" || location.href.split("#")[0] !== expectedUrl) return null;
        const response = await fetch(expectedUrl, { headers: { Range: `bytes=${start}-${start + chunkSize - 1}` } });
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range"));
        if (response.status !== 206 || !range || Number(range[1]) !== start) return null;
        const chunk = await response.blob();
        if (!chunk.size || chunk.size > chunkSize) return null;
        const reader = new FileReader();
        const base64 = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(chunk);
        });
        return { size: Number(range[3]), base64 };
      },
    });
    const chunk = frame?.result;
    if (!chunk) throw new Error("Cannot read the PDF blob");
    data ??= new Uint8Array(chunk.size);
    const bytes = Uint8Array.from(atob(chunk.base64), (char) => char.charCodeAt(0));
    data.set(bytes, offset);
    offset += bytes.length;
  } while (offset < data.length);
  return data;
}
