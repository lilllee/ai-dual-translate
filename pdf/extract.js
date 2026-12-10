// Keep PDF page order and explicit line breaks. Separators between pages count toward the reader limit.
export async function extractPdf(doc, maxChars) {
  let text = "";
  let totalChars = 0;
  let firstPage = 0;
  let lastPage = 0;
  let emptyPages = 0;
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number);
    let content;
    try {
      const { items } = await page.getTextContent();
      content = items.map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join("").trim();
    } finally {
      page.cleanup();
    }
    if (!content) {
      emptyPages++;
      continue;
    }
    const separator = totalChars ? "\n\n" : "";
    const room = maxChars - totalChars - separator.length;
    if (room > 0) {
      text += separator + content.slice(0, room);
      firstPage ||= number;
      lastPage = number;
    }
    totalChars += separator.length + content.length;
  }
  return { text, chars: text.length, totalChars, truncated: totalChars > maxChars, firstPage, lastPage, pages: doc.numPages, emptyPages };
}
