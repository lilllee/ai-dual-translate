// 모델이 쓴 답(간단한 Markdown)을 화면에 그릴 수 있는 조각으로 읽는다.
// HTML 로 바꾸지 않는다: 결과는 { type, ... } 객체 목록이고, 그리는 쪽(content/panel.js)이
// 요소를 직접 만들어 글자를 textContent 로만 넣는다. 그래서 답에 든 꺾쇠나 태그는 그냥 글자다.
// content script(일반 스크립트)와 node 테스트가 함께 쓰므로 import/export 없이 전역에 올린다.
(() => {
  const FENCE = /^\s*```/;
  const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
  const QUOTE = /^\s*>\s?(.*)$/;
  const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;

  // 코드, 링크(주소 안의 괄호 한 겹까지), 굵게, 기울임. 띄어 쓴 별표(3 * 4)는 강조로 보지 않는다.
  const INLINE =
    /`([^`]+)`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*(?=\S)([^*]+?)(?<=\S)\*\*|\*(?=\S)([^*]+?)(?<=\S)\*/g;

  function parseInline(source) {
    const out = [];
    const addText = (text) => {
      if (!text) return;
      const last = out.at(-1);
      if (last?.type === "text") last.text += text;
      else out.push({ type: "text", text });
    };

    let last = 0;
    for (const match of source.matchAll(INLINE)) {
      addText(source.slice(last, match.index));
      last = match.index + match[0].length;
      const [, code, linkText, href, bold, italic] = match;
      if (code !== undefined) out.push({ type: "code", text: code });
      else if (bold !== undefined) out.push({ type: "bold", text: bold.replaceAll("`", "") });
      else if (italic !== undefined) out.push({ type: "italic", text: italic });
      else if (/^https?:\/\//i.test(href)) out.push({ type: "link", text: linkText, href });
      else addText(linkText); // javascript: 같은 주소는 링크로 만들지 않는다
    }
    addText(source.slice(last));
    return out;
  }

  function parseMarkdown(source) {
    const blocks = [];
    let paragraph = null; // 모으는 중인 문단의 줄들
    let quote = null;
    let list = null; // { block, indents, lastLines }
    let code = null; // 모으는 중인 코드 줄들

    const closeText = () => {
      if (paragraph) blocks.push({ type: "paragraph", inline: parseInline(paragraph.join(" ")) });
      if (quote) blocks.push({ type: "quote", inline: parseInline(quote.join(" ")) });
      paragraph = quote = null;
    };
    const closeList = () => {
      if (!list) return;
      for (const item of list.block.items) {
        item.inline = parseInline(item.lines.join(" "));
        delete item.lines;
      }
      blocks.push(list.block);
      list = null;
    };
    const closeAll = () => {
      closeText();
      closeList();
    };

    for (const line of String(source).split(/\r?\n/)) {
      if (code) {
        if (FENCE.test(line)) {
          blocks.push({ type: "code", text: code.join("\n") });
          code = null;
        } else {
          code.push(line);
        }
        continue;
      }
      if (FENCE.test(line)) {
        closeAll();
        code = [];
        continue;
      }
      if (!line.trim()) {
        closeAll();
        continue;
      }

      const heading = line.match(HEADING);
      if (heading) {
        closeAll();
        blocks.push({ type: "heading", level: heading[1].length, inline: parseInline(heading[2]) });
        continue;
      }
      if (RULE.test(line)) {
        closeAll();
        blocks.push({ type: "rule" });
        continue;
      }

      const item = line.match(ITEM);
      if (item) {
        closeText();
        const indent = item[1].length;
        if (!list) list = { block: { type: "list", ordered: item[2] !== undefined, items: [] }, indents: [indent] };
        // 들여쓰기가 깊어지면 한 단계 안쪽, 얕아지면 그만큼 바깥으로.
        while (list.indents.length > 1 && indent < list.indents.at(-1)) list.indents.pop();
        if (indent > list.indents.at(-1)) list.indents.push(indent);
        list.block.items.push({ depth: list.indents.length - 1, lines: [item[3].trim()] });
        continue;
      }
      // 목록 바로 아래의 들여쓴 줄은 앞 항목이 이어진 것.
      if (list && /^\s/.test(line)) {
        list.block.items.at(-1).lines.push(line.trim());
        continue;
      }
      closeList();

      const quoted = line.match(QUOTE);
      if (quoted) {
        if (paragraph) closeText();
        (quote ??= []).push(quoted[1].trim());
        continue;
      }
      if (quote) closeText();
      (paragraph ??= []).push(line.trim());
    }

    if (code) blocks.push({ type: "code", text: code.join("\n") }); // 쓰는 도중이라 아직 닫히지 않은 코드
    closeAll();
    return blocks;
  }

  globalThis.__dualtrMarkdown = { parseMarkdown };
})();
