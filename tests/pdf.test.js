import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPdf } from "../pdf/extract.js";

function documentWith(...pages) {
  return {
    numPages: pages.length,
    async getPage(number) {
      return { getTextContent: async () => ({ items: pages[number - 1] }), cleanup() {} };
    },
  };
}

test("PDF text retains line and page order, skips empty pages and reports the included range", async () => {
  const pdf = documentWith([], [{ str: "첫째", hasEOL: true }, { str: "줄" }], [{ str: "Second page" }]);
  assert.deepEqual(await extractPdf(pdf, 11), {
    text: "첫째\n줄\n\nSecon", chars: 11, totalChars: 17, truncated: true, firstPage: 2, lastPage: 3, pages: 3, emptyPages: 1,
  });
});

test("PDF cutoff inside a separator does not claim to include the next page", async () => {
  const pdf = documentWith([{ str: "one" }], [{ str: "two" }]);
  for (const limit of [3, 4, 5]) {
    const article = await extractPdf(pdf, limit);
    assert.equal(article.lastPage, 1);
    assert.equal(article.text, "one");
    assert.equal(article.truncated, true);
  }
  assert.equal((await extractPdf(pdf, 8)).truncated, false);
});

test("image-only PDFs yield no model input", async () => {
  const article = await extractPdf(documentWith([], [{ str: " " }]), 100);
  assert.equal(article.text, "");
  assert.equal(article.emptyPages, 2);
});
