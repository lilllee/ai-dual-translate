// Obsidian 에 남기는 노트의 글을 만든다: 파일 이름, 노트 본문, 키워드, 공유용 글.
// 읽기 패널(content script), service worker, node 테스트가 함께 쓰므로 import/export 없이 전역에 올린다.
//
// 노트에 들어가는 글은 믿을 수 없다. 정리는 모델이 썼고 원문은 웹 페이지에서 왔다.
// 글 안에 숨은 지시가 모델을 거쳐 그림·iframe·임베드를 노트에 심을 수 있고,
// Obsidian 은 노트를 여는 것만으로 그것들을 불러온다. 그래서 쓰기 전에 다듬는다 (sanitizeNoteBody).
(() => {
  const ZWSP = "\u200B"; // 보이지 않는 글자(폭 없는 빈칸): 플러그인이 명령으로 읽는 표시를 끊는 데 쓴다
  const NUL = "\u0000"; // 다듬는 동안 인라인 코드 자리를 표시한다

  // 윈도우 파일 이름에 못 쓰는 글자, Obsidian 이 파일 이름에서 받지 않는 글자, 제어 문자
  const BAD_NAME = /[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]/g;
  const TITLE_MAX = 80;
  const KEYWORD_MAX_CHARS = 40;
  const KEYWORD_MAX_WORDS = 5; // 이보다 길면 키워드가 아니라 문장이다
  const KEYWORDS_MAX = 7;
  const RELATED_MAX = 3; // 노트에 잇는 관련 글 수: 많으면 읽지 않는다
  const LINK_KINDS = ["same", "differs", "adds"]; // 전에 읽은 글과 이어지는 모양: 같은 말, 다른 말, 빈 곳을 채우는 말 (lib/prompts.js 의 COMPARE_SYSTEM)
  const WHY_MAX = 300;
  const RARE_SHARE = 0.04; // 이만큼의 노트에만 붙은 태그가 드문 태그다 (노트가 적을 때는 한 글에만 붙은 태그)

  const pad = (n) => String(n).padStart(2, "0");
  const lower = (text) => text.toLowerCase();
  const oneSpace = (text) => text.replace(/\s+/g, " ").trim();
  const dropEnd = (text) => text.replace(/[. ]+$/, ""); // 윈도우는 끝이 점·빈칸인 이름을 받지 않는다

  // ---------- 파일 이름 ----------

  // PC 의 현지 날짜 (UTC 가 아니다: 밤에 남긴 글이 다음 날짜로 적히면 안 된다).
  function localDate(now = new Date()) {
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function fileTitle(title, fallback) {
    const clean = dropEnd(oneSpace(String(title ?? "").replace(BAD_NAME, " ")));
    // 글자 단위로 자른다 (이모지 같은 글자가 반으로 잘리지 않게).
    return dropEnd([...clean].slice(0, TITLE_MAX).join("")) || fallback;
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  }

  function noteFileName({ title, url, date }) {
    return `${date} ${fileTitle(title, fileTitle(hostOf(url), "note"))}.md`;
  }

  // 같은 이름이 있으면 " 2", " 3" 을 붙인다. 윈도우는 대소문자만 다른 이름을 같은 파일로 본다.
  function uniqueName(name, taken) {
    const used = new Set([...taken].map(lower));
    if (!used.has(lower(name))) return name;
    const stem = name.replace(/\.md$/i, "");
    for (let n = 2; ; n++) {
      const next = `${stem} ${n}.md`;
      if (!used.has(lower(next))) return next;
    }
  }

  // ---------- 노트 본문 ----------

  // 노트 안의 고정 문구. 화면 문구(i18n.js)가 아니라 노트의 내용이라, 번역할 언어를 따른다: 한국어면 한국어, 그 밖에는 영어.
  // insight, summary, analysis: 그 답이 써 온 소제목 (lib/prompts.js). 옛 버전의 이름도 둔다: 그때 남긴 노트를 덮어쓸 때 옛 정리가 남지 않게.
  const NOTE_LABELS = {
    English: { keywords: "Keywords", memo: "My note", asked: "Questions and answers", explain: "Explain this part", jump: "Find it on the page", related: "Related", kinds: ["Same point", "Different point", "Adds to it"], original: "Original", truncated: "Only the first {chars} characters are kept (of {total}).", insight: ["In one line", "Insights", "Worth quoting", "What to take away", "To try"], summary: ["One-line summary", "Key points", "Worth knowing"], analysis: ["Main claim", "How it is supported", "Strengths", "Weak points and gaps", "Takeaway"] },
    Korean: { keywords: "키워드", memo: "내 메모", asked: "묻고 답한 것", explain: "이 부분 설명", jump: "원문에서 보기", related: "관련 글", kinds: ["같은 점", "다른 점", "이어지는 점"], original: "원문", truncated: "앞 {chars}자만 담았습니다 (전체 {total}자).", insight: ["한 줄", "인사이트", "기억할 문장", "배울 점", "해 볼 것"], summary: ["한 줄 요약", "핵심 내용", "알아둘 점"], analysis: ["핵심 주장", "근거", "강점", "약점과 빈틈", "정리"] },
  };
  // 요약과 분석의 첫 소제목: 옛 노트에 이것이 있으면 그 답을 남긴 적이 있는 노트다.
  const NOTE_FIRST = Object.fromEntries(["summary", "analysis"].map((kind) => [kind, Object.values(NOTE_LABELS).map((labels) => labels[kind][0])]));
  const noteLabels = (languageName) => NOTE_LABELS[languageName] ?? NOTE_LABELS.English;
  const KEYWORD_WORD = `keywords?|${NOTE_LABELS.Korean.keywords}`;
  // 처음 형식의 노트: 본문 첫 줄이 "키워드: [[a]], [[b]]" 였다 (지금은 머리말의 tags 에 쓴다)
  const KEYWORD_LINE = new RegExp(`^\\s*(?:${KEYWORD_WORD})\\s*[:：]`, "i");
  // 모델이 답 앞에 붙이곤 하는 이름표 ("Keywords: …", "Here are the keywords: …")
  const ANSWER_LABEL = new RegExp(`^[^,\\n:：]*(?:${KEYWORD_WORD})[^,\\n:：]*[:：]\\s*`, "i");

  // ---------- 다듬기 ----------
  //
  // 원칙 둘.
  // 1. 글자를 지우지 않는다. 지우면 양옆의 글자가 붙어 새 표시가 생긴다 ("<" + 지운 것 + "%" → "<%").
  //    대신 백슬래시나 보이지 않는 글자를 더해 표시가 글자로만 읽히게 한다.
  // 2. Obsidian 이 어떻게 읽을지 짐작하지 않는다. 읽는 방법이 하나뿐인 모양으로 다시 쓴다:
  //    코드 블록의 울타리는 맨 앞으로 옮기고, 코드인지 아닌지 앞뒤에 따라 달라지는 것은 코드가 아니게 만든다.

  // 인라인 코드(`…`)를 자리 표시로 바꿔 숨긴다. 같은 줄 안에서 같은 길이의 백틱 묶음으로 닫힌 것만 코드다.
  // 같은 줄에서 닫히지 않은 백틱에는 백슬래시를 붙인다: 그대로 두면 다음 줄의 백틱과 짝이 되어,
  // 우리가 코드 안이라고 본 글이 코드 밖에 놓인다.
  function hideInlineCode(line, codes) {
    let out = "";
    let i = 0;
    while (i < line.length) {
      if (line[i] === "\\") {
        // 백슬래시가 붙은 글자는 글자 그대로다: "\`" 는 코드를 열지 않는다.
        out += line.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (line[i] !== "`") {
        out += line[i++];
        continue;
      }
      const length = runLength(line, i);
      const close = closingRun(line, i + length, length);
      if (close < 0) {
        out += "\\`".repeat(length);
        i += length;
        continue;
      }
      const inner = line.slice(i + length, close);
      const ticks = "`".repeat(length);
      // Dataview 는 "=" 나 "$=" 로 시작하는 인라인 코드를 질의로 읽어 실행한다 (앞의 빈칸은 떼고 본다).
      codes.push(ticks + inner.replace(/^(\s*)(?=\$?=)/, (whole, space) => space + ZWSP) + ticks);
      out += NUL + (codes.length - 1) + NUL;
      i = close + length;
    }
    return out;
  }

  function runLength(line, at) {
    let length = 1;
    while (line[at + length] === "`") length++;
    return length;
  }

  function closingRun(line, from, length) {
    let i = from;
    while (i < line.length) {
      if (line[i] !== "`") {
        i++;
        continue;
      }
      const found = runLength(line, i);
      if (found === length) return i;
      i += found;
    }
    return -1;
  }

  // 앞에 붙은 백슬래시가 짝수 개일 때만 하나를 더 붙인다.
  // (이미 "\<" 인 것에 하나를 더 붙이면 "\\<" 가 되어 태그가 되살아난다.)
  const escapeToken = (text, pattern, escaped) =>
    text.replace(pattern, (whole, slashes) => (slashes.length % 2 ? whole : slashes + escaped));

  // 코드 블록 밖의 글 한 덩어리를 다듬는다.
  function sanitizeProse(text) {
    const codes = [];
    let out = text
      .split("\n")
      .map((line) => hideInlineCode(line, codes))
      .join("\n");
    // 링크는 http(s) 만 남긴다 (패널이 답을 그릴 때와 같은 규칙). 주소가 http(s) 가 아니면 "]" 에 백슬래시를 붙여 링크가 되지 못하게 한다.
    // [이름](주소)
    out = escapeToken(out, /(\\*)\](?=\((?!\s*<?https?:\/\/))/gi, "\\]");
    // [이름]: 주소  (참조 정의. 주소가 다음 줄에 있어도 된다). 각주 정의 [^1]: 는 그대로 둔다.
    out = out.replace(/(\[\^[^\]\s]+\]:)|(\\*)\](?=:(?![ \t]*<?https?:\/\/))/gi, (whole, footnote, slashes) =>
      footnote ? whole : slashes.length % 2 ? whole : `${slashes}\\]`,
    );
    // Obsidian 은 $ … $ (수식)와 %% … %% (주석) 안의 백틱을 코드로 보지 않는다.
    // 그러면 우리가 코드 안이라고 본 태그가 실제로는 밖에 놓인다. 둘 다 열지 못하게 한다.
    out = escapeToken(out, /(\\*)\$/g, "\\$");
    out = out.replace(/%(?=%)/g, `%${ZWSP}`);
    // 태그, 위키링크, 그림(임베드)을 글자로 보이게 한다.
    out = escapeToken(out, /(\\*)</g, "\\<");
    out = out.replace(/(\\*)\[\[/g, (whole, slashes) => `${slashes}${slashes.length % 2 ? "" : "\\"}[\\[`);
    out = escapeToken(out, /(\\*)!\[/g, "\\![");
    // 물결 울타리(~~~): 여기까지 온 것은 목록 표시나 인용 표시 뒤에 있는 것이다. 울타리가 되지 못하게 한다.
    out = out.replace(/(\\*)(~{3,})/g, (whole, slashes, run) => slashes + (slashes.length % 2 ? "~" : "\\~") + "\\~".repeat(run.length - 1));
    // 읽은 글의 #태그와 할 일(- [ ])이 내 vault 의 태그 목록과 할 일 목록에 섞이지 않게 한다.
    // 낱말이나 주소 안의 # (C#, a#b, https://…/a#frag)는 태그가 아니므로 그대로 둔다.
    out = out.replace(/(?<![\\\p{L}\p{N}_\/=.?&%+~:@-])(\\*)#(?=[\p{L}\p{N}_\/-])/gu, (whole, slashes) => (slashes.length % 2 ? whole : `${slashes}\\#`));
    out = out.replace(/^([ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[(?=[^\]\n]\])/gm, (whole, marker) => `${marker}\\[`);
    return out.replace(new RegExp(`${NUL}(\\d+)${NUL}`, "g"), (whole, index) => codes[Number(index)]);
  }

  const isSpace = (char) => char === " " || char === "\t";
  // 줄 앞의 빈칸을 max 칸까지 뗀다.
  function dedent(line, max) {
    let at = 0;
    while (at < max && isSpace(line[at])) at++;
    return line.slice(at);
  }
  // 코드 블록을 닫는 줄: 여는 울타리와 같은 글자가 같거나 더 길게 있고, 그 밖에는 빈칸뿐이다.
  // (Markdown 은 세 칸까지만 들여 쓴 것을 닫는 줄로 본다. 우리는 몇 칸이든 닫는 줄로 보고 맨 앞에 다시 쓴다:
  //  그래야 우리가 코드 블록 안에 남긴 줄 가운데 Obsidian 이 닫는 줄로 읽을 것이 없다.)
  function closesFence(line, mark) {
    const rest = line.trim();
    return rest.length >= mark.length && rest.split(mark[0]).join("") === "";
  }

  // 한 번 다듬는다.
  function sanitizeOnce(text) {
    const out = [];
    let prose = []; // 코드 블록 밖의 줄: 모았다가 한꺼번에 다듬는다 (링크가 여러 줄에 걸칠 수 있다)
    let fence = null; // 지금 들어와 있는 코드 블록: { mark: 울타리, indent: 여는 울타리가 들여 쓰인 칸 수 }
    const flush = () => {
      if (prose.length > 0) out.push(sanitizeProse(prose.join("\n")));
      prose = [];
    };

    for (const line of text.split("\n")) {
      if (fence) {
        if (closesFence(line, fence.mark)) {
          out.push(fence.mark);
          fence = null;
        } else {
          out.push(dedent(line, fence.indent));
        }
        continue;
      }
      // 여는 울타리: 앞에 빈칸만 있는 ``` 나 ~~~. 목록 표시(- )나 인용 표시(>) 뒤의 것은 여기서 받지 않는다 (sanitizeProse 가 글자로 만든다).
      // 백틱 울타리의 뒤에는 백틱이 올 수 없다: ```코드``` 는 인라인 코드다.
      const found = /^([ \t]*)(`{3,}|~{3,})(.*)$/.exec(line);
      if (!found || (found[2][0] === "`" && found[3].includes("`"))) {
        prose.push(line);
        continue;
      }
      flush();
      // 울타리는 맨 앞에, 언어 표시 없이 다시 쓴다.
      // 맨 앞: 들여 쓴 울타리가 코드 블록인지는 앞뒤(목록 안인지, 몇 칸인지)에 따라 달라지지만 맨 앞의 울타리는 언제나 코드 블록이다.
      // 언어 표시: ```mermaid, ```dataview, ```dataviewjs 는 코드가 아니라 내용으로 그려지거나 실행된다.
      fence = { mark: found[2], indent: found[1].length };
      out.push(fence.mark);
    }
    flush();
    if (fence) out.push(fence.mark); // 닫히지 않은 코드 블록은 닫는다
    return out.join("\n");
  }

  // Templater 의 <%* … %> 는 Obsidian 안에서 코드를 실행한다. 코드 블록 안에서도, 머리말에서도 읽으므로 어디서나 끊는다.
  const breakTemplater = (text) => text.split("<%").join(`<${ZWSP}%`);

  // 정리나 원문을 Obsidian 이 글자로만 읽게 다듬는다. 닫히지 않은 코드 블록은 닫아서 돌려준다.
  // 헷갈릴 때는 안전한 쪽을 고른다: 코드인지 확실하지 않으면 코드가 아니게 만들고 다듬는다 (코드에 백슬래시가 보일 뿐이다).
  function sanitizeNoteBody(markdown) {
    // 줄바꿈을 하나로 맞춘다 (CR 하나도 줄바꿈이다). NUL 은 자리 표시로 쓰므로 먼저 뺀다.
    let text = String(markdown ?? "")
      .replace(/\r\n?|[\u2028\u2029]/g, "\n")
      .split(NUL)
      .join("");
    // 다듬은 글을 다시 다듬어도 그대로여야 한다. 달라졌다면 첫 번째에 놓친 것이 있다는 뜻이므로 한 번 더 한다.
    for (let pass = 0; pass < 3; pass++) {
      const next = sanitizeOnce(text);
      if (next === text) break;
      text = next;
    }
    return breakTemplater(text);
  }

  // 머리말의 태그 하나. YAML 이 숫자나 참·거짓으로 읽을 것, 사용자가 붙인 태그의 특별한 글자는 따옴표로 감싼다.
  const yamlTag = (tag) => (/(?:^[\d-])|[^\p{L}\p{N}_/-]/u.test(tag) || /^(?:true|false|null|yes|no|on|off|y|n)$/i.test(tag) ? JSON.stringify(tag) : tag);

  // 대소문자만 다른 것은 먼저 나온 표기 하나로.
  function uniqueTags(keywords) {
    const tags = new Map();
    for (const tag of keywords.map(cleanKeyword)) if (tag && !tags.has(lower(tag))) tags.set(lower(tag), tag);
    return [...tags.values()];
  }

  // 묻고 답한 것 하나: 질문을 ### 제목으로, 골라서 물은 부분은 인용으로, 그 아래에 답.
  // 답 안의 제목은 한 단계 낮춘다: "## 원문" 같은 줄이 답에 있으면 다시 남길 때 노트의 절로 잘못 읽는다.
  function askedPair({ question, quote, answer }, labels) {
    const said = oneSpace(String(question ?? ""));
    const heading = said.length > 120 ? `${said.slice(0, 120)}…` : said || labels.explain;
    let fence = "";
    const body = sanitizeNoteBody(answer)
      .trim()
      .split("\n")
      .map((line) => {
        const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
        if (!fence) fence = mark;
        else if (mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = "";
        return fence ? line : line.replace(/^ {0,3}#{1,6}(?=\s)/, "####");
      })
      .join("\n");
    const chosen = oneSpace(String(quote ?? ""));
    return [sanitizeNoteBody(`### ${heading}`), said.length > 120 ? sanitizeNoteBody(said) : "", chosen ? sanitizeNoteBody(`> ${chosen}`) : "", body].filter(Boolean).join("\n\n");
  }

  // 노트 전체. 키워드는 머리말의 tags 에 쓴다 (Obsidian 의 태그 창·검색·그래프가 바로 읽는다).
  // 정리와 원문은 따로 다듬는다: 각자 끝에서 코드 블록이 닫히므로 서로 새지 않는다.
  //   memo: 사용자가 적은 메모. 맨 앞에 둔다 (나중에 다시 열었을 때 내 생각이 먼저 보이게).
  //         메모도 다듬는다: 패널은 웹 페이지 안에 있어서, 메모 칸의 글도 그 페이지가 바꿔 놓을 수 있다.
  //   related: 전에 읽은 관련 글 [{ file, shared, kind, why }] (linkedFirst 가 고른 것). 정리와 원문 사이에 링크로 적는다.
  //            비교한 글이면 어떻게 이어지는지(kind, why)를 그 아래에 적는다: 이것은 모델이 쓴 글이라 다듬는다.
  //            이 링크는 우리가 폴더의 파일 이름으로 만든 것이라 다듬지 않는다 (다듬으면 링크가 글자가 된다).
  //   asked: 묻고 답한 것 [{ question, quote, answer }] (남기기로 골랐을 때만)
  //   previous: 덮어쓸 노트의 글 (새 노트면 ""). 사용자가 적은 것을 여기서 옮겨 온다. 그 글은 다듬지 않는다:
  //             이미 그 폴더에 있던 사용자의 글이고, 다듬으면 직접 건 [[링크]]가 글자가 된다.
  //   title: 글의 제목 전체 (파일 이름의 제목은 80자에서 잘리고 못 쓰는 글자가 빠진다), author·published: 글쓴이와 발행일 (모르면 "")
  //   later: 나중에 다시 볼 글로 표시했으면 true (later: true 속성). 태그로 하지 않는다: 태그가 겹치는 글을 고르는 일이 흐려진다
  //   quoteLinks: 인용에 원문의 그 자리로 가는 링크를 붙일지 (PDF 는 안 된다), introChars: quoteLink 를 볼 것
  //   source: 소개 글이 가리키는 원래 글의 주소 (없으면 "")
  function buildNote({ url, title = "", author = "", published = "", source = "", saved, keywords = [], insight = "", asked = [], text, truncated, chars, totalChars, languageName, memo = "", related = [], previous = "", later = false, quoteLinks = false, introChars = 0 }) {
    const labels = noteLabels(languageName);
    const count = (n) => Number(n ?? 0).toLocaleString("en-US");
    const notice = truncated ? labels.truncated.replace("{chars}", count(chars)).replace("{total}", count(totalChars)) : "";
    const answers = sanitizeNoteBody(insight).trim();
    const kept = keepFromNote(previous, {
      memo: sanitizeNoteBody(memo).trim(),
      insight: quoteLinks ? linkQuotes(answers, labels.jump, { text, url, source, introChars }) : answers,
      asked: asked.map((pair) => askedPair(pair, labels)),
      original: [notice, sanitizeNoteBody(text)].filter(Boolean).join("\n\n"),
    });
    const known = new Set(kept.tags.map(lower));
    const tags = [...kept.tags, ...uniqueTags(keywords).filter((tag) => !known.has(lower(tag)))];
    const links = related
      .filter((note) => linkable(note.file))
      .flatMap((note) => [`- [[${stemOf(note.file)}]] (${uniqueTags(note.shared ?? []).join(", ")})`, ...(note.why ? [`  - **${labels.kinds[LINK_KINDS.indexOf(note.kind)]}**: ${sanitizeNoteBody(oneSpace(note.why))}`] : [])]);

    // 우리가 채우는 속성. 덮어쓸 노트에 같은 이름이 있으면 그것을 이 자리에 그대로 둔다: 사용자가 고쳐 적었을 수 있다.
    const property = (name, value) => {
      const mine = value ? [breakTemplater(`${name}: ${value}`)] : [];
      const at = kept.properties.findIndex((line) => line.toLowerCase().startsWith(`${name}:`));
      if (at < 0) return mine;
      let end = at + 1;
      while (end < kept.properties.length && !PROPERTY.test(kept.properties[end])) end++;
      const old = kept.properties.splice(at, end - at);
      return old.length === 1 && /:\s*$/.test(old[0]) ? mine : old; // 이름만 있고 비어 있으면 채운다
    };
    const quoted = (value) => (value ? JSON.stringify(value) : "");

    const lines = [
      "---",
      ...property("title", quoted(oneSpace(String(title)).slice(0, 300))),
      breakTemplater(`url: ${JSON.stringify(String(url ?? ""))}`),
      ...property("source", /^https?:\/\//i.test(source) ? quoted(noteKey(source)) : ""),
      ...property("author", quoted(oneSpace(String(author)).slice(0, 100))),
      ...property("published", /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : ""),
      `saved: ${kept.saved || saved}`,
    ];
    if (tags.length > 0) lines.push("tags:", ...tags.map((tag) => `  - ${yamlTag(tag)}`));
    // 표시하지 않고 다시 남기면 있던 값을 둔다: Obsidian 에서 다 봤다고 끈 것도, 켜 둔 것도 그대로다.
    if (later) {
      const at = kept.properties.findIndex((line) => /^later:/i.test(line));
      if (at < 0) kept.properties.unshift("later: true");
      else kept.properties[at] = "later: true";
    }
    lines.push(...kept.properties, "---");
    if (kept.top) lines.push(kept.top, "");
    if (kept.memo) lines.push(`## ${labels.memo}`, "", kept.memo, "");
    if (kept.insight) lines.push(kept.insight, "");
    for (const section of kept.sections) lines.push(section, "");
    if (kept.asked) lines.push(`## ${labels.asked}`, "", kept.asked, "");
    if (links.length + kept.links.length > 0) lines.push(`## ${labels.related}`, "", ...links, ...kept.links, "");
    lines.push(`## ${labels.original}`, "", kept.original, "");
    return lines.join("\n");
  }

  // ---------- 덮어쓸 노트에서 지킬 것 ----------
  //
  // 노트는 Obsidian 에서 고쳐 쓰는 파일이다. 우리가 쓴 것만 새로 쓰고 나머지는 옮긴다.
  // 무엇이 우리 것인지는 절의 이름으로 가린다. 우리 절 안의 글은 새 내용이 그 안에 이미 다 있을 때만 옛것을 그대로 둔다
  // (끼워 넣은 글이 남는다). 정리나 원문이 바뀌었으면 그 안을 고친 것은 새 내용으로 바뀐다: 모델이 쓴 옛 줄과 가릴 방법이 없다.

  const labelsOf = (key) => Object.values(NOTE_LABELS).flatMap((labels) => labels[key]);

  // "# 제목"과 "## 제목"에서 나눈다: [{ title, lines }]. 첫 조각은 첫 제목 앞의 글이고 title 이 "" 다. 코드 블록 안의 # 은 제목이 아니다.
  function splitSections(text) {
    const sections = [{ title: "", lines: [] }];
    let fence = "";
    for (const line of text.split("\n")) {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = "";
      const title = fence ? null : /^#{1,2}\s+(.*\S)/.exec(line);
      if (title) sections.push({ title: title[1], lines: [line] });
      else sections.at(-1).lines.push(line);
    }
    return sections;
  }

  const textLines = (text) => text.split("\n").map((line) => line.trimEnd()).filter(Boolean);

  // part 의 줄이 whole 안에 그 순서로 모두 있는가 (사이에 다른 줄이 끼어 있어도 된다)
  function holds(whole, part) {
    const want = textLines(part);
    let i = 0;
    for (const line of textLines(whole)) if (line === want[i]) i++;
    return i === want.length;
  }

  // 원문이 바뀐 글의 옛 원문 절에서, 사용자가 끝에 덧붙인 글. 새 원문의 끝에서부터 옛 절에도 있는 줄을 찾아 그 뒤를 돌려준다.
  // 짧은 줄은 어디에나 있어서 자리를 알려 주지 못한다. 맞는 줄이 하나도 없으면 가릴 수 없으므로 다 돌려준다 (잃는 것보다 낫다).
  function addedAfter(previous, text) {
    const before = textLines(previous);
    const now = textLines(text);
    for (let i = now.length - 1; i >= 0; i--) {
      let at = now[i].length >= 20 ? before.indexOf(now[i]) : -1;
      if (at < 0) continue;
      for (let next = i; now[next] !== undefined && before[at] === now[next]; next++) at++;
      // 빈 줄을 살려 돌려주려고 옛 글에서 자리를 다시 센다
      const lines = previous.split("\n");
      let seen = 0;
      const cut = lines.findIndex((line) => line.trim() && seen++ === at);
      return cut < 0 ? "" : lines.slice(cut).join("\n").trimEnd();
    }
    return previous.trim();
  }

  const PROPERTY = /^([^\s#:-][^:]*):/; // 머리말에서 속성이 시작되는 줄
  // 머리말에서 주소·날짜·태그가 아닌 속성의 줄들 (목록 값은 다음 줄로 이어진다)
  function otherProperties(front) {
    let ours = false;
    return front.filter((line) => {
      const name = PROPERTY.exec(line)?.[1];
      if (name) ours = /^(url|saved|tags?)$/i.test(name.trim());
      return !ours && line.trim() !== "";
    });
  }

  // "관련 글" 절에서 우리가 쓴 줄: [[이름]] (태그), 그 아래의 "다른 점: …", 그리고 GitHub 에서도 눌리게 [이름](이름.md) (태그) 로 바꿔 둔 것.
  const RELATED_WHY = new RegExp(`^\\s+- \\*\\*(?:${labelsOf("kinds").join("|")})\\*\\*: `);
  function isRelatedLine(line) {
    if (/^- \[\[[^\]]+\]\] \([^)]*\)$/.test(line) || RELATED_WHY.test(line)) return true;
    const [, name, href] = /^- \[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\.md\) \([^)]*\)$/.exec(line) ?? [];
    if (!href) return false;
    try {
      return decodeURIComponent(href) === name.replace(/\\(.)/g, "$1");
    } catch {
      return false;
    }
  }

  // memo, insight, asked, original: 새로 쓸 것 (다듬은 글). 옛 노트와 합친 것을 돌려준다.
  function keepFromNote(previous, { memo, insight, asked, original }) {
    const kept = { saved: "", tags: [], properties: [], top: "", memo, insight, asked: asked.join("\n\n"), sections: [], links: [], original };
    const lines = String(previous ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
    const end = lines[0]?.trimEnd() === "---" ? lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---") : -1;
    if (end < 0) return kept;

    const front = lines.slice(1, end);
    kept.saved = front.find((line) => /^saved:/i.test(line))?.slice("saved:".length).trim() ?? "";
    // 직접 붙인 태그는 우리가 쓰지 않는 모양("일/검색")일 수 있어 적힌 그대로 둔다. 처음 형식의 노트는 키워드가 본문에 있다.
    for (const tag of [...frontTags(front), ...(readNoteHead(previous)?.keywords ?? [])]) {
      const same = (other) => lower(other) === lower(tag) || cleanKeyword(other) === tag;
      if (tag && !kept.tags.some(same)) kept.tags.push(tag);
    }
    kept.properties = otherProperties(front);

    const sections = splitSections(lines.slice(end + 1).join("\n"));
    const bodyOf = (section) => section.lines.slice(1).join("\n").trim();
    const wholeOf = (section) => section.lines.join("\n").trim();
    // "원문" 뒤는 모두 원문이다: 글의 소제목도 ## 로 적혀 있다.
    const at = sections.findIndex((section) => labelsOf("original").includes(section.title));
    const mine = at < 0 ? sections : sections.slice(0, at);

    kept.top = mine[0].lines.filter((line) => !KEYWORD_LINE.test(line)).join("\n").trim();

    const oldMemo = mine.filter((section) => labelsOf("memo").includes(section.title)).map(bodyOf).filter(Boolean).join("\n\n");
    if (oldMemo.includes(memo)) kept.memo = oldMemo;
    else if (!memo.includes(oldMemo)) kept.memo = `${oldMemo}\n\n${memo}`;

    // 묻고 답한 것은 쌓인다: 옛것을 그대로 두고, 아직 없는 것만 뒤에 붙인다.
    const oldAsked = mine.filter((section) => labelsOf("asked").includes(section.title)).map(bodyOf).filter(Boolean).join("\n\n");
    kept.asked = [oldAsked, ...asked.filter((pair) => !holds(oldAsked, pair))].filter(Boolean).join("\n\n");

    const fresh = splitSections(insight);
    kept.insight = fresh
      .map((section) => {
        const old = section.title && mine.find((other) => other.title === section.title);
        return wholeOf(old && holds(wholeOf(old), wholeOf(section)) ? old : section);
      })
      .filter(Boolean)
      .join("\n\n");

    // 이번에 새로 만든 종류의 옛 절은 새것으로 바꾼다. 만들지 않은 종류(요약만 남기는데 옛 노트에는 인사이트가 있다)는 그대로 둔다.
    const made = new Set(fresh.map((section) => section.title));
    // "정리"나 "근거"는 직접 만든 절의 이름이기도 하다: 요약과 분석은 그 첫 절이 옛 노트에 있을 때만, 이름마다 첫 번째 것만 우리 것으로 본다.
    const kinds = { insight: labelsOf("insight"), summary: labelsOf("summary"), analysis: labelsOf("analysis") };
    const known = new Set(Object.values(kinds).flat());
    const wasSaved = (kind) => kind === "insight" || mine.some((section) => NOTE_FIRST[kind].includes(section.title));
    const replaced = Object.keys(kinds).filter((kind) => kinds[kind].some((title) => made.has(title)) && wasSaved(kind)).flatMap((kind) => kinds[kind]);
    const once = new Set(replaced); // 한 번씩만 바꿀 이름
    const always = new Set([...labelsOf("memo"), ...labelsOf("asked"), ...labelsOf("related"), ...[...made].filter((title) => !known.has(title))]);
    kept.sections = mine.slice(1).filter((section) => !always.has(section.title) && !once.delete(section.title)).map(wholeOf);
    kept.links = mine
      .filter((section) => labelsOf("related").includes(section.title))
      .flatMap((section) => bodyOf(section).split("\n"))
      .filter((line) => line.trim() && !isRelatedLine(line.trimEnd()));

    if (at >= 0) {
      const old = [...sections[at].lines.slice(1), ...sections.slice(at + 1).flatMap((section) => section.lines)].join("\n").trim();
      if (holds(old, original)) kept.original = old;
      else kept.original = [original.trimEnd(), addedAfter(old, original)].filter(Boolean).join("\n\n");
    }
    return kept;
  }

  // 머리말의 값 하나. 우리는 큰따옴표로 쓰지만, Obsidian 의 속성 편집기가 따옴표를 바꾸거나 떼어 다시 쓸 수 있다.
  function yamlString(value) {
    if (value.startsWith('"')) {
      try {
        return String(JSON.parse(value));
      } catch {
        return value.replace(/^"|"$/g, "");
      }
    }
    if (value.startsWith("'")) return value.replace(/^'|'$/g, "").split("''").join("'");
    return value;
  }

  // 머리말의 tags. Obsidian 의 속성 편집기는 목록(- a)으로 쓰지만, 손으로 쓴 [a, b] 나 a, b 도 읽는다.
  function frontTags(front) {
    const at = front.findIndex((line) => /^tags?:/i.test(line));
    if (at < 0) return [];
    const rest = front[at].slice(front[at].indexOf(":") + 1).trim();
    let items = [];
    if (rest.startsWith("[")) items = rest.replace(/^\[|\]$/g, "").split(",");
    else if (rest) items = rest.split(/[,\s]+/);
    else {
      for (const line of front.slice(at + 1)) {
        const item = /^\s*-\s+(.*)$/.exec(line);
        if (item) items.push(item[1]);
        else if (line.trim() !== "") break;
      }
    }
    return items.map((item) => yamlString(item.trim()));
  }

  // 비교에 쓸 절: 인사이트의 한 줄·인사이트(옛 이름 "배울 점"), 요약의 한 줄 요약·핵심 내용, 분석의 핵심 주장.
  const GIST_TITLES = [["insight", [0, 1, 3]], ["summary", [0, 1]], ["analysis", [0]]].map(([kind, picked]) => Object.values(NOTE_LABELS).flatMap((labels) => picked.map((i) => labels[kind][i])));

  // 노트에서 모델에게 줄 부분만 꺼낸다: 내 메모, 정리, 직접 만든 절. 원문과 관련 글 목록은 뺀다 (길고, 답의 근거는 정리에 있다).
  //   gist: 다른 글과 비교할 때 줄 부분. 글이 말한 것만 담는다: 내 메모, 묻고 답한 것, 직접 만든 절은 넣지 않는다.
  // 확장이 만든 노트가 아니면 null.
  function digestNote(name, text) {
    const head = readNoteHead(text);
    if (!head) return null;
    const lines = String(text).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
    const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---");
    const field = (key) => yamlString(lines.slice(1, end).find((line) => line.toLowerCase().startsWith(`${key}:`))?.slice(key.length + 1).trim() ?? "");
    const sections = splitSections(lines.slice(end + 1).join("\n"));
    const at = sections.findIndex((section) => labelsOf("original").includes(section.title));
    const said = at < 0 ? sections : sections.slice(0, at);
    const join = (chosen) =>
      chosen
        .map((section) => section.lines.filter((line) => !QUOTE_LINK.test(line)).join("\n").trim())
        .filter(Boolean)
        .join("\n\n");
    const body = join(said.filter((section) => !labelsOf("related").includes(section.title)));
    // 인사이트가 있으면 그것으로, 없으면 요약, 그것도 없으면 분석으로.
    const gist = GIST_TITLES.map((titles) => said.filter((section) => titles.includes(section.title))).find((found) => found.length > 0);
    const dated = /^(\d{4}-\d{2}-\d{2}) (.+)$/.exec(stemOf(name));
    return { file: name, title: field("title") || (dated ? dated[2] : stemOf(name)), date: field("saved") || (dated ? dated[1] : ""), url: head.url, source: field("source"), keywords: head.keywords, text: body, gist: join(gist ?? []) };
  }

  // 지금 보는 글을 남긴 적이 있는지: { same, date } 또는 null. notes: digestNote 한 것들.
  // same 이 false 면 이 글 자체가 아니라 원래 글이 같은 노트다 (소개 글을 남겼거나, 소개 글이 가리키는 원래 글을 남겼다).
  function savedBefore(notes, { url, source = "" }) {
    const here = noteKey(url);
    const original = source ? noteKey(source) : "";
    const latest = (found) => found.map((note) => note.date).sort().at(-1);
    const same = notes.filter((note) => noteKey(note.url) === here);
    if (same.length > 0) return { same: true, date: latest(same) };
    const other = notes.filter((note) => (note.source && [here, original].includes(noteKey(note.source))) || (original && noteKey(note.url) === original));
    return other.length > 0 ? { same: false, date: latest(other) } : null;
  }

  // 답이 근거로 든 노트의 번호: "[3]", "[1, 4]". 나온 순서대로 한 번씩.
  function citedNumbers(answer, count) {
    const numbers = [...String(answer ?? "").matchAll(/\[(\d{1,4}(?:\s*,\s*\d{1,4})*)\]/g)].flatMap((match) => match[1].split(",").map(Number));
    return [...new Set(numbers)].filter((n) => n >= 1 && n <= count);
  }

  // 노트의 앞부분에서 주소와 키워드(태그)를 읽는다. 확장이 만든 노트가 아니면 null.
  function readNoteHead(head) {
    const lines = String(head ?? "")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .map((line) => line.trimEnd());
    if (lines[0] !== "---") return null;
    const end = lines.indexOf("---", 1);
    if (end < 0) return null;
    const front = lines.slice(1, end);
    const field = front.find((line) => /^url:/i.test(line));
    const url = field ? yamlString(field.slice("url:".length).trim()) : "";
    if (!url) return null;
    // 처음 형식의 노트는 키워드가 본문 첫 줄의 링크다. 이름표("키워드:")로 시작하는 줄만 그렇게 읽는다:
    // 정리가 [[…]] 로 시작한다고 그것이 키워드는 아니다.
    const first = lines.slice(end + 1).find((line) => line !== "") ?? "";
    const links = KEYWORD_LINE.test(first) ? [...first.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map((match) => match[1]) : [];
    return { url, keywords: uniqueTags([...frontTags(front), ...links]) };
  }

  // 같은 글인지 가리는 열쇠: 주소에서 글 안의 자리(#제목)를 뗀다. 목차를 눌러 주소 끝이 바뀌어도 같은 글이다.
  // "#/…" 와 "#!…" 는 페이지 주소로 쓰이는 것이라 남긴다.
  // 어디서 눌렀는지 적는 꼬리표(utm_… 따위)도 뗀다. 나머지 값은 글을 가리킬 수 있어(topic?id=…) 그대로 둔다.
  function noteKey(url) {
    const text = String(url ?? "");
    const hash = text.indexOf("#");
    const page = hash < 0 ? text : text.slice(0, hash);
    const place = hash >= 0 && /^#[/!]/.test(text.slice(hash)) ? text.slice(hash) : "";
    const at = page.indexOf("?");
    if (at < 0) return page + place;
    const all = page.slice(at + 1).split("&");
    const left = all.filter((pair) => !isTracking(pair));
    if (left.length === all.length) return page + place;
    return page.slice(0, at) + (left.length > 0 ? `?${left.join("&")}` : "") + place;
  }

  // ref 는 버전이나 가지 이름으로도 쓰인다 (?ref=v1.2, ?ref=main): 값이 사이트 이름(hackertab.dev)일 때만 꼬리표다.
  const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|twclid|igshid|mc_cid|mc_eid|mkt_tok|_hsenc|_hsmi)(=|$)/i;
  const isTracking = (pair) => TRACKING.test(pair) || /^ref=(?:[\w-]+\.)+[a-z]{2,}$/i.test(pair);

  // ---------- 전에 읽은 관련 글 ----------

  const stemOf = (name) => String(name ?? "").replace(/\.md$/i, "");
  // 이 글자가 든 이름은 [[링크]] 로 쓸 수 없다 (우리가 지은 이름에는 없지만 사용자가 바꾼 이름에는 있을 수 있다)
  const linkable = (name) => stemOf(name) !== "" && !/[[\]|#^\n]|<%/.test(stemOf(name));

  // 전에 남긴 노트 가운데 이 글과 태그가 겹치는 것: [{ file, title, date, url, shared }].
  //   notes: 폴더의 노트들 [{ name, url, keywords }], keywords: 이 글의 태그, url: 이 글의 주소 (다시 남길 때 자기 자신을 빼려고)
  // 태그가 하나만 겹친 글은 그 태그가 드물 때만 잇는다: 여러 글에 붙은 "AI-Safety" 하나로는 음성 모델 글과 국제 정치 글이 이어진다.
  // 겹치는 태그가 많은 순. 같으면 드문 태그가 겹친 글이 먼저다 (어디에나 붙는 태그보다 몇 글에만 붙은 태그가 더 많이 알려 준다).
  // 그것도 같으면 최근 글 (이름 앞의 날짜).
  // loose: 흔한 태그 하나만 겹친 글도 넣는다 (비교할 때: 정말 이어지는지는 모델이 읽고 가린다).
  function relatedNotes(notes, keywords, { url = "", max = RELATED_MAX, loose = false } = {}) {
    const mine = uniqueTags(keywords);
    const self = url ? noteKey(url) : null;
    const others = notes.filter((note) => !(self && noteKey(note.url) === self));
    const spread = new Map(); // 태그 → 그 태그가 붙은 노트 수
    for (const note of others) for (const tag of new Set(note.keywords.map(lower))) spread.set(tag, (spread.get(tag) ?? 0) + 1);

    const rareTag = (tag) => spread.get(lower(tag)) <= Math.max(1, others.length * RARE_SHARE);

    const found = [];
    for (const note of others) {
      if (!linkable(note.name)) continue;
      const has = new Set(note.keywords.map(lower));
      const shared = mine.filter((tag) => has.has(lower(tag)));
      if (shared.length === 0 || (!loose && shared.length === 1 && !rareTag(shared[0]))) continue;
      const dated = /^(\d{4}-\d{2}-\d{2}) (.+)$/.exec(stemOf(note.name));
      found.push({
        rare: shared.reduce((sum, tag) => sum + 1 / spread.get(lower(tag)), 0),
        note: { file: note.name, title: dated ? dated[2] : stemOf(note.name), date: dated ? dated[1] : "", url: note.url, shared },
      });
    }
    const newerFirst = (a, b) => (a.note.file < b.note.file ? 1 : a.note.file > b.note.file ? -1 : 0);
    return found
      .sort((a, b) => b.note.shared.length - a.note.shared.length || b.rare - a.rare || newerFirst(a, b))
      .slice(0, max)
      .map((entry) => entry.note);
  }

  // 노트에 적을 관련 글을 셋까지 고른다: 비교에서 이어진 글이 먼저이고, 남는 자리는 태그가 겹치는 글(relatedNotes 의 순서)로 채운다.
  //   links: 비교에서 이어진 글 [{ file, kind, why }]. 지금 폴더에서 다시 고른 것(candidates)에 없는 글은 잇지 않는다 (그 사이에 지웠거나 이름을 바꿨다).
  //   candidates: 비교할 때처럼 넓게 고른 것 (relatedNotes 의 loose)
  function linkedFirst(related, links, candidates = related) {
    const linked = (Array.isArray(links) ? links : [])
      .filter((link) => LINK_KINDS.includes(link?.kind) && typeof link.why === "string" && link.why.trim())
      .flatMap(({ file, kind, why }) => candidates.filter((note) => note.file === file).map((note) => ({ ...note, kind, why: why.slice(0, WHY_MAX) })));
    const taken = new Set(linked.map((note) => note.file));
    return [...linked, ...related.filter((note) => !taken.has(note.file))].slice(0, RELATED_MAX);
  }

  // 비교를 부탁한 답에서 이어지는 글을 꺼낸다: [{ index, kind, why }]. 한 줄에 하나씩 "번호 | 제목 | 종류 | 질문 | 문장".
  //   titles: 물어본 글의 제목들. 작은 모델은 번호를 잘못 적곤 한다: 제목까지 맞는 것만 믿고, 어긋나면 제목을 따른다.
  // 질문은 버린다: 두 글이 정말 같은 물음에 답하는지 모델이 먼저 따져 보게 하려고 적게 한 것이다.
  function parseLinks(answer, titles) {
    const said = String(answer ?? "").replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "");
    const names = titles.map(skeleton);
    const matches = (name, title) => !!name && !!title && (name === title || (title.length >= QUOTE_MIN && name.startsWith(title)));
    const links = new Map();
    for (const line of said.split(/\r?\n/)) {
      const parts = line.split("**").join("").replace(/^\s*[-*]\s+/, "").split("|").map(oneSpace);
      const at = parts.findLastIndex((part, i) => i < parts.length - 1 && LINK_KINDS.includes(part.toLowerCase()));
      const why = parts.at(-1).slice(0, WHY_MAX);
      if (at < 2 || !why) continue;
      const title = skeleton(parts.slice(1, at).join("|"));
      const number = Number(parts[0]) - 1;
      const index = matches(names[number], title) ? number : names.findIndex((name) => matches(name, title));
      if (index >= 0 && !links.has(index)) links.set(index, { index, kind: parts[at].toLowerCase(), why });
    }
    return [...links.values()].slice(0, RELATED_MAX);
  }

  // ---------- 키워드 ----------

  // 여러 노트의 키워드를 많이 쓰인 순으로 (같으면 먼저 나온 순). 대소문자만 다른 것은 먼저 나온 표기로 합친다.
  function rankKeywords(lists, max = 200) {
    const counts = new Map();
    for (const keyword of lists.flat()) {
      const entry = counts.get(lower(keyword)) ?? { keyword, count: 0 };
      entry.count++;
      counts.set(lower(keyword), entry);
    }
    return [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, max)
      .map((entry) => entry.keyword);
  }

  // 키워드 하나를 Obsidian 태그로 쓸 수 있게 다듬는다. 키워드로 볼 수 없으면 "".
  // 태그에는 글자, 숫자, "_", "-" 만 쓴다 (공백은 쓸 수 없어 "-" 로 잇는다. "/" 는 태그를 겹쳐 놓는 표시라 쓰지 않는다).
  // 이미 다듬은 태그를 다시 넣으면 그대로 나온다.
  function cleanKeyword(text) {
    const said = oneSpace(String(text ?? ""))
      .replace(/^(?:[-*•]|\d+[.)])\s+/, "") // 글머리표, 번호
      .replace(/^(?:and|or)\s+/i, ""); // "A, B, and C"
    // 문장은 키워드가 아니다: 거절("I can't help with that."), 인사말("Sure!"), 이름표("Here you go:").
    const words = said.split(" ").length;
    if (words > KEYWORD_MAX_WORDS || /[!?]/.test(said) || /[:：]$/.test(said) || (words >= 3 && /[.。]$/.test(said))) return "";
    const tag = said
      .replace(/^[`'"“”‘’*_[\]()\s]+|[`'"“”‘’*_[\]()\s.。]+$/g, "") // 따옴표, 강조 표시, 대괄호, 끝의 마침표
      .replace(/\+\+/g, "pp") // C++ → Cpp
      .replace(/(?<=\p{L})#(?![\p{L}\p{N}])/gu, "sharp") // C# → Csharp
      .replace(/^\./, "dot") // .NET → dotNET
      .replace(/(?<=\d)\.(?=\d)/g, "-") // 2.5D → 2-5D
      .replace(/[\s/]+/g, "-")
      .replace(/[^\p{L}\p{N}_-]+/gu, "")
      .replace(/-{2,}/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "");
    // 숫자뿐인 것은 Obsidian 태그가 될 수 없다.
    if (!/\p{L}/u.test(tag) || [...tag].length > KEYWORD_MAX_CHARS) return "";
    return tag;
  }

  // 키워드 사이를 나누는 것: 쉼표, 그리고 양옆에 빈칸이 있는 "|" 나 가운뎃점.
  const SEPARATOR = /[,;、，]|\s[|·•]\s/;

  // 모델의 답에서 키워드를 꺼낸다. 이미 쓰는 키워드와 대소문자만 다르면 이미 쓰는 표기를 따른다.
  function parseKeywords(answer, existing = []) {
    const known = new Map(uniqueTags(existing).map((tag) => [lower(tag), tag]));
    // 생각을 적는 모델: <think> … </think> 는 답이 아니다. 닫히지 않았으면 그 뒤는 모두 생각이다.
    const said = String(answer ?? "").replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "");
    const lines = said
      .split(/\r?\n/)
      .map((line) => line.replace(ANSWER_LABEL, ""))
      .filter((line) => line.trim() !== "");
    // 여러 줄이면: 쉼표로 나열한 줄이 답이고 그 앞뒤는 인사말이다. 그런 줄이 없으면 한 줄에 하나씩 적은 목록이다.
    const listed = lines.filter((line) => SEPARATOR.test(line));
    const body = (listed.length > 0 ? listed[listed.length - 1] : lines.join("\n")).trim();
    // 해시태그로만 답했으면 ("#LLM #RAG") 빈칸으로 나눈다.
    const pieces = /^(?:#[^\s#]+\s*){2,}$/.test(body) ? body.split(/\s+/) : body.split(new RegExp(`\\n|${SEPARATOR.source}`));
    const tags = new Map();
    for (const piece of pieces) {
      const tag = cleanKeyword(piece);
      if (tag && !tags.has(lower(tag))) tags.set(lower(tag), known.get(lower(tag)) ?? tag);
    }
    return [...tags.values()].slice(0, KEYWORDS_MAX);
  }

  // ---------- 공유용 글 ----------

  // 답의 첫 절("## …" 아래 첫 문단)을 한 줄로. 없으면 "".
  function oneLineOf(insight) {
    const lines = String(insight ?? "").split(/\r?\n/);
    const start = lines.findIndex((line) => /^##\s/.test(line));
    if (start < 0) return "";
    const paragraph = [];
    for (const line of lines.slice(start + 1)) {
      if (/^#/.test(line)) break;
      if (line.trim() === "") {
        if (paragraph.length > 0) break;
        continue;
      }
      paragraph.push(line.trim());
    }
    return oneSpace(paragraph.join(" ").replace(/^[-*]\s+/, "").split("**").join(""));
  }

  // ---------- 기억할 문장: 원문에 그대로 있는 인용만 남긴다 ----------

  const QUOTE_MIN = 8; // 글자가 이보다 적은 인용(이나 줄임표로 이은 조각)은 원문 어디에나 있을 수 있어 가릴 수 없다
  const TAIL_TRIES = 20; // 줄 끝의 번역을 가를 때 살펴볼 괄호의 수
  // 낱말만 남긴 뼈대: 글자와 숫자만, 소문자로, 낱말 사이는 빈칸 하나로. 따옴표·문장 부호·강조 표시·빈칸이 달라도
  // 낱말이 같으면 같은 문장으로 본다. 낱말의 경계는 남긴다: 다 붙이면 "3.5"와 "35", "not able"과 "notable"이 같아진다.
  // 결합 부호(\p{M})도 남긴다: 태국어나 데바나가리에서는 그것이 모음이라, 지우면 다른 낱말이 같아진다.
  const skeleton = (text) =>
    String(text ?? "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
      .trim();
  const inParens = (line) => /^[(（][\s\S]*[)）]$/.test(line);
  // 낱말을 띄어 쓰지 않는 글자: 이 글자 옆에서는 낱말의 경계를 따질 수 없다.
  const UNSPACED = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]";
  const STARTS_UNSPACED = new RegExp(`^${UNSPACED}`, "u");
  const ENDS_UNSPACED = new RegExp(`${UNSPACED}$`, "u");

  // 조각이 원문의 뼈대에 낱말 단위로 있는 자리 (from 부터). 없으면 -1.
  function findPiece(piece, body, from) {
    for (let at = body.indexOf(piece, from); at >= 0; at = body.indexOf(piece, at + 1)) {
      const end = at + piece.length;
      const opens = at === 0 || body[at - 1] === " " || STARTS_UNSPACED.test(piece) || ENDS_UNSPACED.test(body.slice(Math.max(0, at - 2), at));
      const closes =
        end === body.length ||
        body[end] === " " ||
        ENDS_UNSPACED.test(piece) ||
        STARTS_UNSPACED.test(body.slice(end, end + 2)) ||
        // 낱말 끝에 붙은 각주 번호 ("operate2."): 글자로 끝난 조각 뒤에 숫자만 붙어 있으면 낱말은 거기서 끝난 것이다.
        (/\p{L}$/u.test(piece) && /^\p{N}{1,3}(?: |$)/u.test(body.slice(end, end + 4)));
      if (opens && closes) return at;
    }
    return -1;
  }

  // 인용이 원문(의 뼈대)에 있는가. 줄임표로 이은 인용은 조각이 모두, 그 순서로 있어야 한다.
  // 조각마다 길이를 본다: 합만 보면 원문에 흩어진 낱말을 줄임표로 이어 없는 문장을 만들 수 있다.
  function quoteIsReal(quote, body) {
    const pieces = quote.split(/…|\.{3,}/).map(skeleton).filter(Boolean);
    if (pieces.length === 0) return false;
    let from = 0;
    for (const piece of pieces) {
      if (piece.replace(/ /g, "").length < QUOTE_MIN) return false;
      const at = findPiece(piece, body, from);
      if (at < 0) return false;
      from = at + piece.length;
    }
    return true;
  }

  // 인용이 글의 어디에 있는가: { start, end } (글자 자리) 또는 null. quoteIsReal 과 같은 눈으로 찾는다.
  function locateQuote(quote, text) {
    // 뼈대의 글자마다 원래 글에서의 자리를 적어 둔다.
    let body = "";
    const from = [];
    const to = [];
    let gap = false;
    for (const { 0: letter, index } of String(text ?? "").matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
      for (const char of letter.normalize("NFKC").toLowerCase()) {
        if (!/[\p{L}\p{N}\p{M}]/u.test(char)) {
          gap = true;
          continue;
        }
        const piece = gap && body ? ` ${char}` : char;
        gap = false;
        body += piece;
        for (let i = 0; i < piece.length; i++) {
          from.push(index);
          to.push(index + letter.length);
        }
      }
    }
    const pieces = String(quote ?? "").split(/…|\.{3,}/).map(skeleton).filter(Boolean);
    let start = -1;
    let end = 0;
    for (const piece of pieces) {
      const at = findPiece(piece, body, end);
      if (at < 0) return null;
      if (start < 0) start = at;
      end = at + piece.length;
    }
    return start < 0 ? null : { start: from[start], end: to[end - 1] };
  }

  // 인용이 있는 자리로 바로 가는 주소: { href, inOriginal } 또는 null. 브라우저가 #:~:text= 뒤의 글자를 찾아 그 자리를 보여 준다.
  // introChars: 소개 글 뒤에 원래 글을 이어 붙였으면 원래 글이 시작하는 자리. 그 뒤의 인용은 원래 글의 주소로 간다.
  function quoteLink(quote, { text, url, source = "", introChars = 0 }) {
    const found = locateQuote(quote, text);
    if (!found) return null;
    const inOriginal = introChars > 0 && found.start >= introChars;
    const page = String((inOriginal ? source : url) ?? "").split(":~:")[0];
    if (!/^https?:\/\//i.test(page)) return null;
    // 긴 문장은 앞 네 낱말과 뒤 네 낱말로 가리킨다. 띄어 쓰지 않는 언어에서는 낱말 가운데를 자르면 찾지 못하므로 통째로 적는다.
    const encode = (words) => encodeURIComponent(words.join(" ")).replace(/[-()'*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    const words = text.slice(found.start, found.end).split(/\s+/);
    const place = words.length > 9 ? `${encode(words.slice(0, 4))},${encode(words.slice(-4))}` : encode(words);
    return { href: `${page}${page.includes("#") ? "" : "#"}:~:text=${place}`, inOriginal };
  }

  // 정리의 인용마다 그 자리로 가는 링크를 붙인다. 원문에서 찾지 못한 인용에는 붙이지 않는다.
  // 다듬은 뒤에 붙인다: 이 링크는 우리가 만든 것이다.
  function linkQuotes(markdown, label, page) {
    const out = [];
    let fence = "";
    let quote = null;
    const close = () => {
      const link = quote && quoteLink(quote, page);
      if (link) out.push(">", `> [${label}](${link.href})`);
      quote = null;
    };
    for (const line of markdown.split("\n")) {
      const quoted = fence ? null : /^> ?(.*)$/.exec(line);
      if (quoted) quote ??= quoted[1];
      else close();
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = "";
      out.push(line);
    }
    close();
    return out.join("\n");
  }
  const QUOTE_LINK = /^> \[[^\]]+\]\(\S+:~:text=\S+\)$/;

  // 번역을 같은 줄 끝에 괄호로 붙인 인용을 가른다. 인용에도 번역에도 괄호가 있을 수 있어서,
  // 뒤의 괄호부터 차례로 "그 앞까지가 원문에 있는가"를 본다.
  function splitTail(content, body) {
    if (!/[)）]$/.test(content)) return null;
    let tries = 0;
    for (let at = content.length - 1; at > 0 && tries < TAIL_TRIES; at -= 1) {
      if (content[at] !== "(" && content[at] !== "（") continue;
      tries += 1;
      const quote = content.slice(0, at).trim();
      if (quote && quoteIsReal(quote, body)) return { quote, translation: content.slice(at) };
    }
    return null;
  }

  // 인사이트의 답에서 인용(">" 로 시작하는 줄)을 원문과 맞춰 본다. 원문에 그대로 없는 인용은 뺀다:
  // 모델이 지어낸 문장이 노트에 원문의 말처럼 남으면 안 된다. 절의 제목이 무엇이든(언어가 달라도) 인용 줄만 보고 가린다.
  // 남긴 인용 뒤의 괄호 줄은 그 번역이다. 모델마다 적는 모양이 달라서(> 를 붙이거나 안 붙이거나, 빈 줄을 두거나, 같은 줄 끝에 적거나)
  // 한 가지로 고쳐 쓴다: 인용, 빈 인용 줄, 번역. 빼낸 인용 뒤의 괄호 줄은 그 번역이므로 함께 뺀다. 인용이 다 빠진 절은 제목도 뺀다.
  // title: 글의 제목. 제목을 되풀이한 인용도 뺀다: 노트의 이름에 이미 있어서 따로 기억할 것이 없다.
  function keepRealQuotes(insight, text, { title = "" } = {}) {
    const source = String(insight ?? "");
    if (!/^[ \t]*>/m.test(source)) return source;
    const body = skeleton(text);
    const name = ` ${skeleton(title)} `;
    const repeatsTitle = (quote) => name.includes(` ${skeleton(quote)} `);
    const out = [];
    let fence = null; // 코드 블록 안이면 그 울타리의 글자
    let last = null; // 방금 남긴 인용: 그 뒤의 괄호 줄을 번역으로 받는다
    let held = []; // 남긴 인용 뒤의 빈 줄: 번역이 이어지면 버리고, 아니면 그대로 쓴다
    let orphan = false; // 방금 인용을 뺐다: 이어지는 괄호 줄(그 번역)도 함께 뺀다
    let dropped = false; // 빼낸 것이 있다
    let cleaning = false; // 방금 줄을 뺐다: 그 자리에 겹쳐 남는 빈 줄을 줄인다
    let section = null; // 지금 절: { at: 제목 줄의 자리, dropped: 이 절에서 뺀 인용이 있다 }

    const isBlank = (line) => line.trim() === "";
    const awaiting = () => last !== null && !last.translated;
    const flush = () => {
      out.push(...held);
      held = [];
    };
    const closeSection = () => {
      if (section?.dropped && out.slice(section.at + 1).every(isBlank)) out.length = section.at;
    };
    const keep = (quote) => {
      flush();
      if (/^[ \t]*>/.test(out.at(-1) ?? "")) out.push(""); // 인용마다 따로 떨어진 인용문으로
      out.push(`> ${quote}`);
      last = { translated: false };
      orphan = cleaning = false;
    };
    const translate = (line) => {
      held = [];
      out.push(">", `> ${line}`);
      last.translated = true;
    };
    const drop = () => {
      flush();
      last = null;
      dropped = cleaning = orphan = true;
      if (section) section.dropped = true;
    };
    // 인용도 번역도 아닌 줄: 그대로 쓴다.
    const pass = (line) => {
      flush();
      out.push(line);
      last = null;
      orphan = cleaning = false;
    };

    // 줄 끝이 CRLF 인 답: \r 이 남으면 인용 줄을 알아보지 못해 가리지 않은 채 지나간다.
    for (const line of source.split(/\r\n|\r|\n/)) {
      const mark = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1][0];
      if (fence || mark) {
        if (!fence) fence = mark;
        else if (mark === fence) fence = null;
        pass(line);
        continue;
      }
      const quoted = /^[ \t]*>[ \t]?(.*)$/.exec(line);
      const content = (quoted ? quoted[1] : line).trim();
      if (content === "") {
        if (quoted) continue; // 인용 안의 빈 줄 (인용과 번역 사이): 다시 쓸 때 넣는다
        if (awaiting()) held.push(line);
        else if (!(cleaning && isBlank(out.at(-1) ?? ""))) out.push(line);
        continue;
      }
      // 괄호 줄은 앞 인용의 번역이다. 원문에 있는 괄호 문장은 번역이 아니다: 그것까지 번역으로 받으면
      // 한 번 거른 답을 다시 거를 때 모양이 달라진다.
      if (inParens(content) && !quoteIsReal(content, body)) {
        if (awaiting()) {
          translate(content);
          continue;
        }
        if (orphan) continue; // 빼낸 인용의 번역
      }
      if (!quoted) {
        if (/^#{1,6}\s/.test(line)) {
          flush();
          closeSection();
          section = { at: out.length, dropped: false };
        }
        pass(line);
        continue;
      }
      const real = quoteIsReal(content, body);
      const tail = real ? null : splitTail(content, body);
      if ((real || tail) && repeatsTitle(tail?.quote ?? content)) {
        drop();
      } else if (real) {
        keep(content);
      } else if (tail) {
        keep(tail.quote);
        translate(tail.translation);
      } else {
        drop();
      }
    }
    flush();
    closeSection();
    if (!dropped) return out.join("\n");
    // 뺀 자리의 끝에 남은 빈 줄을 정리한다. 끝의 줄바꿈은 원래대로.
    while (out.length > 0 && isBlank(out.at(-1))) out.pop();
    return out.length > 0 && source.endsWith("\n") ? `${out.join("\n")}\n` : out.join("\n");
  }

  // 팀즈·카톡에 붙여 넣을 글: 제목, (내 메모), 한 줄, 주소.
  function shareText({ title, url, insight, memo = "" }) {
    return [oneSpace(String(title ?? "")), oneSpace(String(memo ?? "")), oneLineOf(insight), url].filter(Boolean).join("\n");
  }

  globalThis.__dualtrNotes = {
    localDate,
    fileTitle,
    noteFileName,
    uniqueName,
    noteLabels,
    sanitizeNoteBody,
    buildNote,
    readNoteHead,
    digestNote,
    citedNumbers,
    savedBefore,
    locateQuote,
    quoteLink,
    noteKey,
    rankKeywords,
    cleanKeyword,
    parseKeywords,
    oneLineOf,
    shareText,
    relatedNotes,
    linkedFirst,
    parseLinks,
    keepRealQuotes,
  };
})();
