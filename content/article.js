// 지금 보는 페이지에서 "본문"만 골라 글로 만든다 (요약·분석에 쓴다).
// 메뉴, 사이드바, 댓글, 바닥글, 숨은 글, 우리가 붙인 번역문은 뺀다.
// content script(일반 스크립트)와 node 테스트가 함께 쓰므로 import/export 없이 전역에 올린다.
// 화면(DOM)을 읽는 것은 extract 하나뿐이고, 나머지는 순수 함수다.
(() => {
  // ---------- 순수 함수 ----------

  // 글 조각들을 모델이 읽기 좋은 글로 잇는다. 제목·목록·인용·코드에는 표시를 붙인다.
  function formatBlocks(blocks) {
    const parts = [];
    let previousKind = null;
    for (const block of blocks) {
      const text = block.kind === "code" ? block.text.replace(/^\n+|\s+$/g, "") : block.text.trim();
      if (!text) continue;
      let line;
      if (block.kind === "heading") line = `${"#".repeat(Math.min(Math.max(block.level, 1), 4))} ${text}`;
      else if (block.kind === "item") line = `- ${text}`;
      else if (block.kind === "quote") line = `> ${text}`;
      else if (block.kind === "code") {
        // 울타리는 코드 안의 가장 긴 백틱 줄보다 길게 쓴다: Markdown 을 설명하는 글의 코드에는 ``` 가 들어 있다.
        const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
        const fence = "`".repeat(Math.max(3, longest + 1));
        line = fence + "\n" + text + "\n" + fence;
      }
      else line = text;

      // 이어진 목록 항목은 한 줄씩, 그 밖에는 빈 줄로 나눈다.
      if (block.kind === "item" && previousKind === "item") parts[parts.length - 1] += `\n${line}`;
      else parts.push(line);
      previousKind = block.kind;
    }
    return parts.join("\n\n");
  }

  // 너무 긴 글은 한도 안의 마지막 문단 경계에서 자른다 (경계가 너무 앞이면 한도에서 그냥 자른다).
  function truncateText(text, maxChars) {
    if (text.length <= maxChars) return { text, truncated: false };
    const boundary = text.lastIndexOf("\n\n", maxChars);
    return { text: text.slice(0, boundary >= maxChars * 0.6 ? boundary : maxChars), truncated: true };
  }

  // 본문 글자의 대부분(share)을 품은 가장 안쪽 상자를 찾는다: 맨 위에서 시작해,
  // 어느 한 자식이 대부분을 차지하는 동안 그 자식으로 내려간다.
  function dominantNode(root, weightOf, childrenOf, share = 0.75) {
    let node = root;
    for (;;) {
      const total = weightOf(node);
      if (total <= 0) return node;
      let best = null;
      for (const child of childrenOf(node)) {
        if (!best || weightOf(child) > weightOf(best)) best = child;
      }
      if (!best || weightOf(best) < total * share) return node;
      node = best;
    }
  }

  const fold = (value) => value.replace(/\s+/g, " ").trim().toLowerCase();

  // 본문으로 볼 만한 글: 링크뿐인 줄과 짧은 줄은 아니다.
  const isContent = (block) => block.text.length >= 25 && block.linkChars < block.text.length * 0.5;

  // 댓글이 본문보다 훨씬 길면 글자의 대부분을 품은 상자는 댓글 묶음이고, 그 앞의 본문이 통째로 빠진다.
  // 글 제목과 고른 상자(inRoot) 사이에 남은 글이 본문이다. 화면 순서의 blocks 에서 그것을 돌려준다.
  // 제목을 찾지 못하거나, 제목이 상자 안에 있거나, 사이의 글이 글쓴이·날짜 줄 정도면 빈 목록 (상자만 쓴다).
  const LEAD_MIN = 100;
  function leadBlocks(blocks, pageTitles) {
    const end = blocks.findIndex((block) => block.inRoot);
    // 탭 제목에는 사이트 이름이 붙는다 ("글 제목 | 사이트"). 가장 긴 조각을 글 제목으로 보고,
    // 그런 줄이 없으면 첫 조각으로 다시 찾는다 (제목이 사이트 이름보다 짧은 글).
    const pieces = pageTitles.map((title) => fold(title).split(/\s+[|·•»:–—-]+\s+/));
    const longest = pieces.map((list) => list.reduce((a, b) => (b.length > a.length ? b : a)));
    for (const name of [...longest, ...pieces.map((list) => list[0])]) {
      if (name.length < 4) continue;
      // 제목 줄에는 출처 주소 같은 것이 더 붙기도 한다. 제목을 언급할 뿐인 긴 문단은 제목 줄이 아니다.
      const isTitle = (block) => block.text.length <= name.length + 60 && fold(block.text).includes(name);
      if (blocks.some((block) => block.inRoot && block.kind === "heading" && isTitle(block))) return [];
      const start = blocks.findIndex(isTitle);
      if (start < 0 || start >= end) continue;
      const lead = blocks.slice(start + 1, end);
      return contentChars(lead) >= LEAD_MIN ? lead : [];
    }
    return [];
  }

  // 댓글 묶음의 제목. 아래의 것은 이 말만으로 댓글인 줄 안다: "댓글과 토론", "댓글 12개", "12 Comments", "Hacker News 의견들".
  const COMMENTS_SURE =
    /^(댓글과 토론|(댓글|답글|의견) ?[(（]?\d+[)）]?개?|\d+개의 (댓글|답글|의견)|(hacker news|lobste\.?rs|reddit) (의견|댓글|comments?)들?|\d+ (comments?|responses?|replies)|(comments?|responses?|replies|discussion) ?[(（]\d+[)）]|leave a (comment|reply)|コメント ?[(（]?\d+[)）]?件?|(评论|評論) ?[(（]?\d+[)）]?条?)$/;
  // 이 말만으로는 모른다: 코딩 규칙을 적은 글에도 "Comments" 절이 있다. 그 뒤에 같은 단계의 절이 더 없을 때만 댓글로 본다.
  const COMMENTS_MAYBE = /^(댓글|답글|comments?|responses?|replies|コメント|评论|評論)$/;
  const COMMENTS_AFTER = 200; // 앞에 본문이 이만큼은 있어야 댓글을 뺀다: 질문 한 줄에 답이 달린 글은 토론이 곧 내용이다
  const contentChars = (blocks) => blocks.filter(isContent).reduce((sum, block) => sum + block.text.length, 0);

  // 제목("댓글과 토론")부터 그 절이 끝나는 곳까지를 뺀다.
  function withoutCommentSection(blocks) {
    for (let at = 0; at < blocks.length; at++) {
      const { kind, level, text } = blocks[at];
      if (kind !== "heading" || text.length > 40) continue;
      const sure = COMMENTS_SURE.test(fold(text));
      if (!sure && !COMMENTS_MAYBE.test(fold(text))) continue;
      const next = blocks.findIndex((block, i) => i > at && block.kind === "heading" && block.level <= level);
      if (!sure && next >= 0) continue;
      if (contentChars(blocks.slice(0, at)) < COMMENTS_AFTER) return blocks;
      return [...blocks.slice(0, at), ...withoutCommentSection(next < 0 ? [] : blocks.slice(next))];
    }
    return blocks;
  }

  // 소개 글(링크를 올리고 이야기하는 사이트)이 가리키는 원래 글: 글 제목에 걸린, 다른 사이트로 가는 링크.
  //   links: [{ href, text }] (페이지 순서대로), pageTitles: fold 한 페이지 제목들, host: 이 페이지의 호스트
  // 제목과 똑같은 글자의 링크만 본다: 본문 속의 링크나 "출처" 링크는 무엇을 가리키는지 알 수 없다. 없으면 null.
  function originalLink(links, pageTitles, host) {
    const bare = (name) => name.toLowerCase().replace(/^www\./, "");
    const here = bare(host);
    for (const { href, text } of links) {
      const name = fold(text);
      if (name.length < 4 || !/^https?:\/\//i.test(href)) continue;
      const isTitle = pageTitles.some((title) => title.startsWith(name) && /^\s*([|·•–—:-]|$)/.test(title.slice(name.length)));
      if (!isTitle) continue;
      let there;
      try {
        there = bare(new URL(href).hostname);
      } catch {
        continue;
      }
      if (there !== here && !there.endsWith(`.${here}`) && !here.endsWith(`.${there}`)) return { href, text: text.replace(/\s+/g, " ").trim() };
    }
    return null;
  }

  // ---------- 글쓴이와 발행일 ----------

  // 날짜는 적힌 그대로의 날(YYYY-MM-DD)만 쓴다: 시간대를 바꾸면 하루가 밀린다. 알아볼 수 없으면 "".
  function dayOf(value) {
    const text = String(value ?? "").trim();
    const written = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text);
    let parts = written?.slice(1).map(Number);
    if (!parts) {
      const date = /[a-z]{3}/i.test(text) && /\d{4}/.test(text) ? new Date(text) : null; // "Dec 1, 2026"
      if (!date || Number.isNaN(date.getTime())) return "";
      parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
    }
    const [year, month, day] = parts;
    const real = new Date(year, month - 1, day);
    if (year < 1990 || real.getMonth() !== month - 1 || real.getDate() !== day) return ""; // 1970-01-01, 2026-13-40
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const AUTHOR_MAX = 100;
  // 글쓴이 자리에 주소나 문장이 든 곳이 있다. 사람(이나 단체)의 이름처럼 보이는 것만 받는다.
  function cleanAuthor(value) {
    const name = String(value ?? "").replace(/\s+/g, " ").trim().replace(/^by\s+/i, "");
    return name && name.length <= AUTHOR_MAX && !/(?:^(?:https?:|www\.|@?$))|[<>{}]/i.test(name) ? name : "";
  }

  // 페이지에 든 구조화된 정보(JSON-LD)에서 글의 글쓴이와 발행일을 찾는다. texts: <script type="application/ld+json"> 의 글들
  function linkedData(texts) {
    const found = { author: "", published: "" };
    const list = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
    const visit = (node, depth) => {
      if (!node || typeof node !== "object" || depth > 4) return;
      if (Array.isArray(node)) return node.forEach((item) => visit(item, depth + 1));
      if (list(node["@type"]).some((type) => /(Article|Posting|Report)$/.test(String(type)))) {
        const names = list(node.author).map((author) => cleanAuthor(typeof author === "string" ? author : author?.name));
        found.author ||= cleanAuthor([...new Set(names.filter(Boolean))].join(", "));
        found.published ||= dayOf(node.datePublished);
      }
      visit(node["@graph"], depth + 1);
      visit(node.mainEntity, depth + 1);
    };
    for (const text of texts) {
      try {
        visit(JSON.parse(text), 0);
      } catch {
        // 깨진 JSON 을 넣어 둔 페이지가 있다
      }
    }
    return found;
  }

  // 글쓴이와 발행일: 구조화된 정보 → 머리의 meta → 글 안의 표시. 확실하지 않으면 비워 둔다 (틀린 이름이 노트에 남는 것보다 낫다).
  function bylineOf(doc) {
    const data = linkedData([...doc.querySelectorAll('script[type="application/ld+json"]')].map((script) => script.textContent));
    const meta = (...names) =>
      names.map((name) => doc.querySelector(`meta[property="${name}" i], meta[name="${name}" i], meta[itemprop="${name}" i]`)?.content).filter(Boolean);
    const first = (values, clean) => values.map(clean).find(Boolean) ?? "";
    const articles = doc.querySelectorAll("article");
    const times = [...doc.querySelectorAll('[itemprop="datePublished"]'), ...(articles.length === 1 ? articles[0].querySelectorAll("time[datetime]") : [])];
    return {
      author: data.author || first([...meta("author", "article:author", "citation_author", "dc.creator"), doc.querySelector('[rel="author"], [itemprop="author"]')?.textContent], cleanAuthor),
      published:
        data.published ||
        first([...meta("article:published_time", "datePublished", "citation_publication_date", "dc.date", "date", "pubdate"), ...times.map((time) => time.getAttribute("datetime") ?? time.getAttribute("content"))], dayOf),
    };
  }

  // 프레임별 결과 중 하나를 고른다. 보통은 맨 위 프레임이지만, 본문이 iframe 안에 있는 블로그도 있다.
  function pickFrame(results) {
    const found = results.filter((result) => result.article?.text);
    if (found.length === 0) return null;
    const best = found.reduce((a, b) => (b.article.chars > a.article.chars ? b : a));
    const top = found.find((result) => result.frameId === 0);
    if (top && top.article.chars >= 500 && top.article.chars >= best.article.chars * 0.2) return top;
    return best;
  }

  // ---------- 화면에서 본문 읽기 ----------

  const SKIP = [
    "script", "style", "noscript", "template", "svg", "math", "canvas", "iframe", "object",
    "nav", "aside", "footer", "form", "button", "select", "textarea", "input", "dialog",
    "[role=navigation]", "[role=banner]", "[role=contentinfo]", "[role=complementary]", "[role=search]",
    "[role=dialog]", "[role=alert]", "[aria-hidden=true]", "[hidden]",
    ".dualtr-wrapper", ".dualtr-toast", ".dualtr-panel-host",
  ].join(", ");
  const MAIN = "article, main, [role=main]";
  const INLINE_DISPLAY = /^(inline|contents|ruby)/;
  // 본문이 아닐 가능성이 큰 상자의 class·id. 낱말이 어디에 있든 / 맨 앞에 있을 때만.
  const NOISE_ANYWHERE =
    /^(.*[_-])?(comments?|disqus|sidebar|related|recommend(ed|ations?)?|newsletter|subscribe|cookies?|consent|popup|modal|advert(isement)?s?|sponsor(ed)?|promo(tion)?s?|breadcrumbs?|pagination)([_-].*)?$/i;
  const NOISE_AT_START = /^(tags?|ads?|toc|share|sharing|social|widgets?|footer|reply|replies)([_-].*)?$/i;
  // 댓글 상자의 이름 ("comment-list", "commentTD"). "comments-open" 처럼 상태를 적은 이름은 글 전체에 붙는다.
  const COMMENT_NAME = /^((.*[_-])?([Cc]omments?|disqus)([_-].*)?|[Cc]omments?[A-Z].*|(reply|replies)([_-].*)?)$/;
  const COMMENT_STATE = /^(has|with|no|show|hide)[_-]|[_-](open|opened|closed|enabled|disabled|on|off)$/i;

  // 글자를 담은 가장 가까운 블록 요소를 찾는 함수
  function blockFinder({ body, defaultView: view }) {
    const displays = new Map();
    return (element) => {
      for (let el = element; el && el !== body; el = el.parentElement) {
        let display = displays.get(el);
        if (display === undefined) displays.set(el, (display = view.getComputedStyle(el).display));
        if (!INLINE_DISPLAY.test(display)) return el;
      }
      return body;
    };
  }

  // 인용을 화면의 글에서 찾아 고르고 그 자리로 옮긴다. 찾았으면 true. (찾는 일은 content/notes.js 의 locateQuote)
  function showQuote(quote, doc = document) {
    if (!doc.body) return false;
    const blockOf = blockFinder(doc);
    const places = []; // 글자 요소마다 모은 글에서의 시작 자리
    let text = "";
    let last = null;
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue.trim()) {
        if (text) text += " "; // 낱말 사이의 빈칸만 든 요소
        continue;
      }
      if (parent.closest(SKIP) || !(parent.checkVisibility?.({ visibilityProperty: true }) ?? true)) continue;
      const block = blockOf(parent);
      if (last && block !== last) text += "\n"; // 문단이 다르면 낱말이 이어 붙지 않게
      last = block;
      places.push({ node, at: text.length });
      text += node.nodeValue;
    }
    const found = globalThis.__dualtrNotes.locateQuote(quote, text);
    if (!found) return false;

    const first = places.findLast(({ at }) => at <= found.start);
    const end = places.findLast(({ at }) => at < found.end);
    const range = doc.createRange();
    range.setStart(first.node, found.start - first.at);
    range.setEnd(end.node, found.end - end.at);
    const view = doc.defaultView;
    const selection = view.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    first.node.parentElement.scrollIntoView({ block: "center" });
    // 화면보다 긴 문단이면 가운데로 옮겨도 그 문장은 밖에 있을 수 있다.
    const { top, bottom } = range.getBoundingClientRect();
    if (top < 0 || bottom > view.innerHeight) view.scrollBy(0, top - view.innerHeight / 3);
    return true;
  }

  function extract(doc = document, { maxChars = Infinity } = {}) {
    const body = doc.body;
    if (!body) return null;

    // 1) 글자를 가장 가까운 블록 요소별로 모은다.
    const blockOf = blockFinder(doc);
    const skipped = new Map();
    const isSkipped = (element) => {
      let skip = skipped.get(element);
      if (skip === undefined) {
        const header = element.closest("header");
        skip = !!element.closest(SKIP) || (!!header && !header.closest(MAIN)); // 글 밖의 header 는 사이트 머리말
        skipped.set(element, skip);
      }
      return skip;
    };

    // 블록 요소 → { pieces: [{ text, linkChars }], breaks, code }
    // pieces: 한 블록 안에서도 <br> 두 개로 문단을 나눈 글이 있다 (옛날식 페이지). 그 조각들.
    const found = new Map();
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent) continue;
      const isBreak = node.nodeType === Node.ELEMENT_NODE;
      if (isBreak && node.localName !== "br") continue;

      // 코드 블록은 줄마다 요소가 나뉘어 있어도 pre 하나를 한 덩어리로 본다.
      const pre = parent.closest("pre");
      const block = pre ?? blockOf(parent);
      let entry = found.get(block);
      const value = isBreak ? "" : node.nodeValue;
      if (!value.trim()) {
        // 줄바꿈 태그, 또는 낱말 사이의 빈칸. 글이 시작된 블록에서만 뜻이 있다.
        if (!entry) continue;
        if (isBreak) entry.breaks++;
        else if (entry.breaks === 0) entry.pieces.at(-1).text += " ";
        continue;
      }
      if (isSkipped(parent)) continue;
      if (!entry) found.set(block, (entry = { pieces: [{ text: "", linkChars: 0 }], breaks: 0, code: !!pre }));

      if (entry.breaks >= 2 && entry.pieces.at(-1).text.trim()) entry.pieces.push({ text: "", linkChars: 0 });
      else if (entry.breaks === 1) entry.pieces.at(-1).text += " ";
      entry.breaks = 0;
      const piece = entry.pieces.at(-1);
      piece.text += value;
      if (parent.closest("a")) piece.linkChars += value.trim().length;
    }

    let blocks = [];
    for (const [el, entry] of found) {
      if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue; // 숨은 글
      if (entry.code) {
        // innerText 는 화면에 보이는 줄바꿈을 그대로 준다.
        const text = el.innerText ?? entry.pieces.map((piece) => piece.text).join("\n");
        if (text.trim()) blocks.push({ el, kind: "code", level: 0, text, linkChars: 0 });
        continue;
      }
      const heading = /^h([1-6])$/.exec(el.localName);
      const kind = heading ? "heading" : el.localName === "li" ? "item" : el.closest("blockquote") ? "quote" : "paragraph";
      for (const piece of entry.pieces) {
        const text = piece.text.replace(/\s+/g, " ").trim();
        if (text) blocks.push({ el, kind, level: heading ? Number(heading[1]) : 0, text, linkChars: piece.linkChars });
      }
    }
    if (blocks.length === 0) return null;

    const ogTitle = doc.querySelector('meta[property="og:title"]')?.content?.trim() ?? "";
    const pageTitles = [ogTitle, doc.title].map(fold).filter(Boolean);

    // 2) 댓글·사이드바 같은 상자에 든 글을 뺀다. 단, 그 이름이 붙은 상자가 사실은 본문을 품고 있으면
    //    (페이지 글의 절반 이상이거나 안에 article·h1 이 있으면) 빼지 않는다.
    //    댓글 상자는 절반이 넘어도 뺀다: 제목과 그 상자 사이에 본문이 따로 있으면 그 상자는 본문이 아니다.
    const sumInto = (map, list, amount) => {
      for (const block of list) {
        for (let el = block.el; el; el = el.parentElement) {
          map.set(el, (map.get(el) ?? 0) + amount(block));
          if (el === body) break;
        }
      }
    };
    const allChars = new Map();
    sumInto(allChars, blocks, (block) => block.text.length);
    const total = allChars.get(body) ?? 0;
    const noisy = new Map();
    const commentBoxes = new Set(); // 댓글이라서 뺀 상자
    const leadBefore = (element) => leadBlocks(blocks.map((block) => ({ ...block, inRoot: element.contains(block.el) })), pageTitles);
    const isNoise = (element) => {
      let noise = noisy.get(element);
      if (noise === undefined) {
        const names = `${element.id} ${typeof element.className === "string" ? element.className : ""}`.split(/\s+/);
        const comments = names.some((name) => COMMENT_NAME.test(name) && !COMMENT_STATE.test(name));
        if ((allChars.get(element) ?? 0) <= total * 0.5) {
          noise =
            (comments || names.some((name) => NOISE_ANYWHERE.test(name) || NOISE_AT_START.test(name))) && !element.querySelector(`${MAIN}, h1`);
        } else {
          noise = comments && !element.querySelector("h1") && contentChars(leadBefore(element)) >= COMMENTS_AFTER;
        }
        if (noise && comments) commentBoxes.add(element);
        noisy.set(element, noise);
      }
      return noise;
    };
    const all = blocks;
    const isIn = (test) => (block) => {
      for (let el = block.el; el && el !== body; el = el.parentElement) if (test(el)) return true;
      return false;
    };
    const quiet = all.filter((block) => !isIn(isNoise)(block));
    blocks = withoutCommentSection(quiet);
    // 댓글을 빼고 남은 것이 거의 없으면 토론이 곧 내용이다 (질문 한 줄에 답이 달린 글): 댓글을 도로 넣는다.
    if (contentChars(blocks) < COMMENTS_AFTER && commentBoxes.size > 0) {
      const kept = new Set([...quiet, ...all.filter(isIn((el) => commentBoxes.has(el)))]);
      blocks = all.filter((block) => kept.has(block));
    }
    if (blocks.length === 0) return null;

    // 3) 본문 글자의 대부분을 품은 가장 안쪽 상자를 고른다. 링크뿐인 줄·짧은 줄은 무게에 넣지 않는다.
    const weights = new Map();
    sumInto(weights, blocks.filter(isContent), (block) => block.text.length);
    const leaves = new Set(blocks.map((block) => block.el));
    const root = dominantNode(
      body,
      (el) => weights.get(el) ?? 0,
      (el) => [...el.children].filter((child) => weights.has(child) && !leaves.has(child)),
    );

    // 4) 그 상자 안의 글을 순서대로 잇는다 (상자 앞에 본문이 남았으면 그것부터).
    //    링크만 모인 짧은 줄(태그·공유 단추 줄)은 뺀다.
    for (const block of blocks) block.inRoot = root.contains(block.el);
    const kept = [...leadBlocks(blocks, pageTitles), ...blocks.filter((block) => block.inRoot)].filter(
      (block) => block.kind === "heading" || !(block.linkChars > block.text.length * 0.7 && block.text.length < 100),
    );
    const full = formatBlocks(kept);
    if (!full) return null;
    const { text, truncated } = truncateText(full, maxChars);

    // 제목: 페이지 제목(탭 제목·og:title)에 들어 있는 h1·h2 가 글 제목이다. h1 이 사이트 이름인 곳이 있어서
    // h1 이라고 바로 믿지 않는다. 그런 제목이 없으면 본문 상자 안의 h1, 그것도 없으면 페이지 제목.
    const named = blocks.filter(
      (block) =>
        block.kind === "heading" &&
        block.level <= 2 &&
        block.text.length >= 4 &&
        pageTitles.some((pageTitle) => pageTitle.includes(fold(block.text))),
    );
    const headline =
      named.find((block) => block.inRoot) ??
      named.reduce((a, b) => (!a || b.text.length > a.text.length ? b : a), null) ??
      blocks.find((block) => block.kind === "heading" && block.level === 1 && block.inRoot);
    // 소개 글이면 원래 글로 가는 링크의 글자가 곧 제목이다 (탭 제목에는 사이트 이름이 붙어 있다).
    const links = [...body.querySelectorAll("a[href]")].map((link) => ({ href: link.href, text: link.textContent }));
    const original = originalLink(links, pageTitles, doc.location.hostname);
    const title = original?.text || headline?.text || ogTitle || doc.title.trim() || "";

    return { title, url: doc.location.href, text, chars: text.length, totalChars: full.length, truncated, source: original?.href ?? "", ...bylineOf(doc) };
  }

  globalThis.__dualtrArticle = { extract, showQuote, formatBlocks, truncateText, dominantNode, leadBlocks, withoutCommentSection, originalLink, dayOf, linkedData, pickFrame };
})();
