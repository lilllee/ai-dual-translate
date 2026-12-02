// 링크·굵은 글씨를 번역문에도 살리기 위한 번호 표시(<t1>…</t1>) 처리.
// 원문의 링크·강조 요소를 번호 표시로 바꿔 보내고, 번역문에 돌아온 표시를 해석한다.
// content script(일반 스크립트)와 node 테스트가 함께 쓰므로 import/export 없이 전역에 올린다.
(() => {
  const TAG = /<(\/?)t(\d+)>/g;

  // 번역문을 [{ text } | { id, children }] 나무로 읽는다.
  // 표시가 깨져 있으면(모르는 번호, 짝이 안 맞음, 중복) null — 호출한 쪽이 일반 글로 넣는다.
  // 번호 하나가 통째로 빠진 것은 허용한다(그 링크만 번역문에 없을 뿐이다).
  function parseTagged(translation, ids) {
    const known = new Set(ids);
    const seen = new Set();
    const root = { children: [] };
    const stack = [root];
    const addText = (text) => {
      if (text) stack.at(-1).children.push({ text });
    };

    let last = 0;
    for (const match of translation.matchAll(TAG)) {
      addText(translation.slice(last, match.index));
      last = match.index + match[0].length;
      const id = Number(match[2]);

      if (match[1] === "") {
        if (!known.has(id) || seen.has(id)) return null;
        seen.add(id);
        const node = { id, children: [] };
        stack.at(-1).children.push(node);
        stack.push(node);
      } else {
        if (stack.length === 1 || stack.at(-1).id !== id) return null;
        stack.pop();
      }
    }
    if (stack.length !== 1) return null;
    addText(translation.slice(last));
    return root.children;
  }

  const stripTags = (text) => text.replace(TAG, "");

  globalThis.__dualtrRich = { parseTagged, stripTags };
})();
