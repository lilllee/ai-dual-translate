// content script: 본문 블록을 찾아 원문 아래에 번역문을 붙인다.
// 모든 프레임에서 돌지만, 켜라는 메시지를 받기 전에는 아무것도 하지 않는다.
(() => {
  if (globalThis.__dualtrLoaded) return; // 두 번 주입돼도 한 번만 동작
  globalThis.__dualtrLoaded = true;

  const { shouldTranslateText, needsLanguageDetection, isDetectedAsTarget, isNavLike, groupBlocks, nearestGroup, isSameText, pickTextColor } =
    globalThis.__dualtrRules;
  const { parseTagged, stripTags } = globalThis.__dualtrRich;
  const { t } = globalThis.__dualtrI18n;
  const IS_TOP = window === window.top;

  // 블록 상태: pending(화면에 들어오길 기다림) → loading → done | failed, 또는 skipped(번역 대상 아님)
  const STATE = "data-dualtr-state";
  const UNCLAMP = "data-dualtr-unclamp";
  const OWN = ".dualtr-wrapper, .dualtr-toast, .dualtr-style, .dualtr-panel-host"; // 읽기 패널(panel.js)도 우리 것
  const HEADING = "h1, h2, h3, h4, h5, h6, [role=heading]";
  const EXCLUDE = [
    "nav", "button", "select", "option", "textarea", "input", "pre", "code", "kbd", "samp",
    "script", "style", "noscript", "template", "svg", "math", "canvas", "audio", "video", "iframe", "object",
    "[contenteditable]:not([contenteditable=false])", "[aria-hidden=true]",
    "[role=navigation]", "[role=menu]", "[role=menubar]", "[role=menuitem]",
    "[role=tab]", "[role=tablist]", "[role=button]", "[role=toolbar]",
    ".notranslate", "[translate=no]",
  ].join(", ");
  const INLINE_DISPLAY = /^(inline|contents|ruby)/;
  // 숨겨진(display:none) 요소는 계산된 display로 인라인 여부를 알 수 없어 태그로 판단한다.
  const INLINE_TAGS = new Set([
    "a", "abbr", "b", "bdi", "bdo", "cite", "data", "del", "dfn", "em", "font", "i", "ins", "label", "mark",
    "q", "s", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr",
  ]);
  // 번역문에도 살릴 인라인 요소 (링크·강조). span 같은 꾸밈용 요소는 글자만 가져온다.
  const KEEP_TAGS = new Set([
    "a", "abbr", "b", "cite", "code", "del", "em", "i", "ins", "kbd", "mark", "q", "s", "samp", "small",
    "strong", "sub", "sup", "u", "var",
  ]);
  const HAS_LETTER = /\p{L}/u;
  const OBSERVE = { childList: true, subtree: true, characterData: true };

  let wanted = false; // 마지막으로 받은 지시 (켜기/끄기)
  let applying = false;
  let active = false;
  let paused = false; // 서버 오류로 새 요청을 멈춘 상태 (붙은 번역문은 유지)
  let config = null;
  let generation = 0; // 끌 때마다 올려서, 늦게 도착한 응답을 버린다
  let resumes = 0; // 멈췄다 재개할 때마다 올려서, 재개 전에 출발한 요청의 실패로 다시 멈추지 않게 한다

  let intersection = null;
  let mutation = null;
  let styleSheet = null;
  let waiting = []; // 화면에 들어와 묶이기를 기다리는 블록
  let groups = []; // 보낼 묶음
  let inFlight = 0;
  let lastStart = 0;
  let flushTimer = null;
  let pumpTimer = null;
  let scanTimer = null;
  const dirtyRoots = new Set();
  const tracked = new Set(); // 상태 속성을 붙인 블록 (Shadow DOM 안쪽은 document 에서 검색되지 않아 따로 기억한다)
  const wrappers = new Map(); // 블록 → 번역문 요소
  const unclamped = new Set(); // 높이 제한을 풀어 준 요소
  const shadowRoots = new Set(); // 스타일을 넣고 지켜보는 shadow root
  const cache = new Map(); // 원문 → 번역문 (이 문서 안에서만. 껐다 켤 때 다시 요청하지 않는다)

  // 팝업에서 번역 모델을 바꾸면 예전 모델의 번역을 다시 쓰지 않는다. (이미 붙은 번역문은 그대로 둔다)
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) cache.clear();
  });

  // 마지막으로 우클릭한 자리. 메뉴를 눌렀다는 알림에는 어디서 눌렀는지가 없어서 기억해 둔다.
  let pointed = null;
  window.addEventListener("contextmenu", (event) => (pointed = new WeakRef(event.composedPath()[0])), true);

  // 켜기·끄기·멈춤·재개는 background 가 탭의 모든 프레임에 함께 알린다.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message?.type) {
      case "dualtr:getState": // 맨 위 프레임에만 묻는다
        sendResponse({ active: wanted, paused });
        break;
      case "dualtr:set":
        wanted = !!message.active;
        void apply(); // 끝나기를 기다리지 않는다
        break;
      case "dualtr:pause":
        if (active) pause(message.message);
        break;
      case "dualtr:resume":
        if (active) resume();
        break;
      case "dualtr:one": // 우클릭 메뉴의 '이 문단 번역'
        void translateOne(pointed?.deref());
        break;
      case "dualtr:redo": // 팝업의 '다시 번역': 기억한 번역을 버리고 처음부터 다시 받는다
        cache.clear();
        if (active) {
          deactivate();
          void apply();
        }
        break;
    }
  });

  // 새 글이 떴음을 알린다: 늘 번역하기로 한 사이트면 background 가 켠다. 어느 사이트인지는 여기서 모른다
  // (설정에는 API 키도 있어 페이지마다 읽어 두지 않는다). 미리 받아 두는 중인 페이지는 실제로 열릴 때 알린다.
  if (IS_TOP) {
    const ready = () => chrome.runtime.sendMessage({ type: "dualtr:ready" }).catch(() => {});
    if (document.prerendering) document.addEventListener("prerenderingchange", ready, { once: true });
    else ready();
  }

  // ---------- 켜기 / 끄기 ----------

  async function apply() {
    if (applying) return;
    applying = true;
    try {
      while (wanted !== active) {
        if (!wanted) {
          deactivate();
        } else if (!(await activate())) {
          wanted = false; // 이 프레임에서는 켜지 않는다
        }
      }
    } finally {
      applying = false;
    }
  }

  async function activate() {
    if (!document.body) return false;
    // 확장이 다시 올라오는 중이거나(업데이트·새로고침) 설정을 읽지 못하면 받지 못한다 → 이 프레임에서는 켜지 않는다.
    config = await chrome.runtime.sendMessage({ type: "dualtr:getConfig" }).catch(() => null);
    if (!config) return false;
    // 광고·추적용 같은 작은 프레임은 건너뛴다.
    if (!IS_TOP && (innerWidth < config.rules.minFrameWidth || innerHeight < config.rules.minFrameHeight)) return false;
    if (!wanted) return false; // 설정을 기다리는 사이에 끄라는 지시가 왔다

    active = true;
    paused = false;
    // 페이지가 로딩 중일 때 확장이 올라오면 스크립트만 들어오고 스타일은 빠지는 경우가 있다 → 직접 넣는다.
    if (!stylesApplied()) addStyles(document);
    intersection = new IntersectionObserver(onIntersect, { rootMargin: config.rules.rootMargin });
    mutation = new MutationObserver(onMutations);
    mutation.observe(document.body, OBSERVE);
    document.addEventListener("load", onChildFrameLoad, true);
    scan(document.body);
    return true;
  }

  function deactivate() {
    active = false;
    paused = false;
    generation++;
    inFlight = 0;
    intersection.disconnect();
    mutation.disconnect();
    document.removeEventListener("load", onChildFrameLoad, true);
    [flushTimer, pumpTimer, scanTimer].forEach(clearTimeout);
    flushTimer = pumpTimer = scanTimer = null;
    waiting = [];
    groups = [];
    dirtyRoots.clear();

    wrappers.forEach((wrapper) => wrapper.remove());
    wrappers.clear();
    tracked.forEach((block) => block.removeAttribute(STATE));
    tracked.clear();
    unclamped.forEach((el) => el.removeAttribute(UNCLAMP));
    unclamped.clear();
    [document, ...shadowRoots].forEach((root) => {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== styleSheet);
      root.querySelectorAll(".dualtr-style").forEach((el) => el.remove());
    });
    shadowRoots.clear();
    removeToast();
  }

  // 켜져 있는 동안 새로 뜬(또는 다른 주소로 이동한) 하위 프레임에는 켜기 지시가 닿지 않았다
  // → background 에 다시 알려 달라고 한다. (프레임의 content script 가 들어갈 시간을 조금 준다)
  function onChildFrameLoad(event) {
    if (!/^(IFRAME|FRAME)$/.test(event.target?.tagName ?? "")) return;
    setTimeout(() => {
      if (active) chrome.runtime.sendMessage({ type: "dualtr:frameLoaded" }).catch(() => {});
    }, 400);
  }

  // ---------- 번역할 블록 찾기 ----------

  // root(요소 또는 shadow root) 아래에서 "잎 블록"(글자를 직접 담고, 안에 글자 든 다른 블록이 없는 블록)을
  // 찾아 지켜본다. Shadow DOM 안쪽까지 내려간다.
  function scan(root) {
    if (!root.isConnected) return;
    const displays = new Map();
    const candidates = new Set();
    collect(root, candidates, displays);

    const containers = new Set(); // 글자 든 블록을 안에 품은 블록 → 잎이 아니다
    for (const block of candidates) {
      for (let p = composedParent(block); p; p = composedParent(p)) {
        if (candidates.has(p)) containers.add(p);
      }
    }

    for (const block of candidates) {
      if (containers.has(block)) continue;
      const state = block.getAttribute(STATE);
      if (state) {
        // 페이지가 블록 안을 다시 그려 번역문이 사라졌으면 처음부터 다시.
        const lostWrapper = state === "done" && !block.contains(wrappers.get(block) ?? null);
        if (!lostWrapper) continue;
      } else {
        const outer = composedParent(block);
        if (block.querySelector(`[${STATE}]`) || (outer && closestComposed(outer, `[${STATE}]`))) continue; // 이미 처리한 블록과 겹친다
      }
      setState(block, "pending");
      intersection.observe(block);
    }
  }

  function collect(root, candidates, displays) {
    const hosts = [];
    if (root.nodeType === Node.ELEMENT_NODE && shadowOf(root)) hosts.push(root);

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (shadowOf(node)) hosts.push(node);
        continue;
      }
      if (!HAS_LETTER.test(node.nodeValue)) continue;
      const parent = node.parentElement ?? shadowHost(node);
      if (!parent || closestComposed(parent, EXCLUDE)) continue;
      const block = nearestBlock(parent, displays);
      if (block) candidates.add(block);
    }

    for (const host of hosts) {
      if (closestComposed(host, EXCLUDE)) continue;
      const shadow = shadowOf(host);
      adopt(shadow);
      collect(shadow, candidates, displays);
    }
  }

  function nearestBlock(element, displays) {
    for (let el = element; el && el !== document.documentElement; el = composedParent(el)) {
      let display = displays.get(el);
      if (display === undefined) {
        display = getComputedStyle(el).display;
        displays.set(el, display);
      }
      const inline = display === "none" ? INLINE_TAGS.has(el.localName) : INLINE_DISPLAY.test(display);
      if (!inline) return el;
    }
    return null;
  }

  // ---------- Shadow DOM ----------

  // 열린 shadow root, 그리고 커스텀 요소의 닫힌 shadow root (확장 전용 API).
  function shadowOf(element) {
    if (element.shadowRoot) return element.shadowRoot;
    if (!element.localName.includes("-")) return null;
    try {
      return chrome.dom?.openOrClosedShadowRoot?.(element) ?? null;
    } catch {
      return null;
    }
  }

  const shadowHost = (node) => (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
  const composedParent = (element) => element.parentElement ?? shadowHost(element);

  // closest() 는 shadow root 경계를 넘지 못한다 → 호스트를 타고 바깥까지 올라가며 찾는다.
  function closestComposed(element, selector) {
    for (let el = element; el; ) {
      const found = el.closest(selector);
      if (found) return found;
      const root = el.getRootNode();
      el = root instanceof ShadowRoot ? root.host : null;
    }
    return null;
  }

  // 페이지의 스타일시트는 shadow root 안에 적용되지 않는다 → 우리 스타일을 따로 넣고, 변화도 따로 지켜본다.
  function adopt(shadow) {
    if (shadowRoots.has(shadow)) return;
    shadowRoots.add(shadow);
    mutation.observe(shadow, OBSERVE);
    addStyles(shadow);
  }

  // root: document 또는 shadow root
  function addStyles(root) {
    try {
      if (!styleSheet) {
        styleSheet = new CSSStyleSheet();
        styleSheet.replaceSync(config.css);
      }
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, styleSheet];
    } catch {
      const style = document.createElement("style");
      style.className = "dualtr-style";
      style.textContent = config.css;
      (root.head ?? root).appendChild(style);
    }
  }

  function stylesApplied() {
    const probe = document.createElement("font");
    probe.className = "dualtr-wrapper";
    document.body.appendChild(probe);
    const applied = getComputedStyle(probe).display === "block";
    probe.remove();
    return applied;
  }

  // ---------- 변화 감시 ----------

  function onMutations(records) {
    for (const record of records) {
      // 변화가 일어난 자리: 요소, shadow root, 또는 (글자가 바뀐 경우) 그 글자의 부모
      const target = record.target.nodeType === Node.TEXT_NODE ? record.target.parentNode : record.target;
      if (!target || target.closest?.(OWN)) continue; // 우리가 넣은 요소 안의 변화

      if (record.type === "characterData") {
        dirtyRoots.add(target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (!node.matches(OWN)) dirtyRoots.add(node);
        } else if (node.nodeType === Node.TEXT_NODE) {
          dirtyRoots.add(target);
        }
      }
      // 페이지가 우리 번역문을 지운 경우 → 그 블록을 다시 살핀다.
      for (const node of record.removedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && node.matches(".dualtr-wrapper")) dirtyRoots.add(target);
      }
    }
    if (dirtyRoots.size > 0 && !scanTimer) scanTimer = setTimeout(rescan, config.batch.debounceMs);
  }

  function rescan() {
    scanTimer = null;
    const roots = dirtyRoots.size > 50 ? [document.body] : [...dirtyRoots];
    dirtyRoots.clear();
    roots.forEach(scan);
  }

  // ---------- 화면에 들어온 블록 처리 ----------

  function setState(block, state) {
    block.setAttribute(STATE, state);
    tracked.add(block);
  }

  function onIntersect(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const block = entry.target;
      intersection.unobserve(block);
      if (block.getAttribute(STATE) !== "pending") continue;
      prepare(block, entry.boundingClientRect);
    }
    scheduleFlush();
  }

  function scheduleFlush() {
    if (active && waiting.length > 0 && !flushTimer) flushTimer = setTimeout(flush, config.batch.debounceMs);
  }

  function prepare(block, rect) {
    if (paused) {
      setState(block, "failed"); // '다시 시도' 때 함께 처리된다
      return;
    }
    const text = normalize(block.innerText);
    if (!isWorthTranslating(block, text, rect)) {
      setState(block, "skipped");
      return;
    }
    // 영어·스페인어처럼 글자 종류로 가릴 수 없는 언어로 번역할 때는, 이미 그 언어인 문단인지 브라우저에 묻는다.
    // 답을 기다리는 동안 블록은 pending 으로 남는다 (그 사이에 꺼지면 아무것도 하지 않는다).
    if (!needsLanguageDetection(config.targetLanguage.code) || !chrome.i18n?.detectLanguage) {
      enqueue(block, text, rect);
      return;
    }
    const startedIn = generation;
    Promise.resolve()
      .then(() => chrome.i18n.detectLanguage(text))
      .catch(() => null) // 감지하지 못하면 지금까지처럼 모델에 보낸다
      .then((detection) => {
        if (startedIn !== generation || !active || block.getAttribute(STATE) !== "pending") return;
        if (isDetectedAsTarget(detection, config.targetLanguage.code)) setState(block, "skipped");
        else if (paused) setState(block, "failed");
        else enqueue(block, text, rect);
        scheduleFlush();
      })
      .catch(() => {
        // 붙이는 사이에 페이지가 블록을 치운 경우 등: 실패로 두어 다음에 다시 보이면 다시 해 본다.
        if (startedIn === generation && block.getAttribute(STATE) === "pending") setState(block, "failed");
      });
  }

  function enqueue(block, text, rect) {
    // 링크·강조가 있으면 번호 표시를 단 원문을 보낸다. 없으면 글자 그대로.
    const rich = toSource(block, text);
    const item = { block, text, source: rich?.source ?? text, elements: rich?.elements ?? null, top: rect.top };
    const cached = cache.get(item.source);
    if (cached !== undefined) {
      showTranslation(item, cached);
      return;
    }
    insertWrapper(block);
    setState(block, "loading");
    waiting.push(item);
  }

  // 블록 안의 링크·강조 요소를 <t1>…</t1> 같은 번호 표시로 바꾼 원문을 만든다.
  // 살릴 요소가 없거나, 화면에 보이는 글자와 어긋나면(숨은 글자 등) null → 글자만 보낸다.
  function toSource(block, text) {
    if (/[<>]/.test(text)) return null; // 원문의 꺾쇠와 표시가 헷갈린다
    const elements = new Map();
    let nextId = 0;
    const walk = (parent) => {
      let out = "";
      for (const node of parent.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          out += node.nodeValue;
        } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(OWN)) {
          if (node.localName === "br") {
            out += " ";
          } else if (!KEEP_TAGS.has(node.localName)) {
            out += walk(node);
          } else {
            const id = ++nextId;
            const inner = walk(node);
            if (inner.trim()) {
              elements.set(id, node);
              out += `<t${id}>${inner}</t${id}>`;
            } else {
              out += inner;
            }
          }
        }
      }
      return out;
    };
    const source = normalize(walk(insertionTarget(block)));
    if (elements.size === 0 || !isSameText(stripTags(source), text)) return null;
    return { source, elements };
  }

  function isWorthTranslating(block, text, rect) {
    if (rect.width < 2 || rect.height < 2) return false; // 화면 낭독기 전용 등 사실상 안 보이는 글
    if (block.checkVisibility && !block.checkVisibility({ visibilityProperty: true })) return false;
    const isHeading = !!closestComposed(block, HEADING);
    if (!shouldTranslateText(text, { isHeading }, { ...config.rules, targetLanguage: config.targetLanguage.code })) {
      return false;
    }
    if (isHeading) return true;
    const linkTexts = [...block.querySelectorAll("a")].map((a) => normalize(a.textContent)).filter(Boolean);
    return !isNavLike(text, linkTexts, config.rules);
  }

  const normalize = (text) => text.replace(/\s+/g, " ").trim();

  // ---------- 번역문 요소 ----------

  function insertWrapper(block) {
    const wrapper = document.createElement("font");
    wrapper.className = "notranslate dualtr-wrapper dualtr-loading";
    wrapper.setAttribute("translate", "no");
    wrapper.lang = config.targetLanguage.code;
    const color = mainTextColor(block);
    if (color) wrapper.style.color = color;
    insertionTarget(block).appendChild(wrapper);
    wrappers.set(block, wrapper);
    return wrapper;
  }

  // 원문의 주된 글자 색. 제목 링크는 검정인데 블록 기본색은 회색인 경우처럼
  // 블록 색을 그냥 물려받으면 번역문이 원문과 다른 색으로 보인다.
  function mainTextColor(block) {
    const parts = [];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const chars = node.nodeValue.trim().length;
      const parent = node.parentElement;
      if (!chars || !parent || parent.closest(OWN)) continue;
      parts.push({ color: getComputedStyle(parent).color, chars, inLink: !!parent.closest("a") });
    }
    return pickTextColor(parts);
  }

  // 블록의 글자가 전부 인라인 요소 하나 안에 있으면(예: 제목 전체가 링크) 그 안쪽에 넣는다.
  // 그래야 번역문이 원문과 같은 색·굵기로 보인다.
  function insertionTarget(block) {
    let target = block;
    for (;;) {
      const children = [...target.childNodes].filter(
        (node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.nodeValue.trim()),
      );
      const only = children.length === 1 ? children[0] : null;
      if (
        only?.nodeType !== Node.ELEMENT_NODE ||
        !only.textContent.trim() ||
        only.matches(EXCLUDE) ||
        !INLINE_DISPLAY.test(getComputedStyle(only).display)
      ) {
        return target;
      }
      target = only;
    }
  }

  function removeWrapper(block) {
    wrappers.get(block)?.remove();
    wrappers.delete(block);
  }

  function showTranslation({ block, text, elements }, translation) {
    if (isSameText(text, elements ? stripTags(translation) : translation)) {
      // 번역해도 원문 그대로인 글(고유명사 제목 등)은 줄을 추가하지 않는다.
      removeWrapper(block);
      setState(block, "skipped");
      return;
    }
    let wrapper = wrappers.get(block);
    if (!wrapper || !block.contains(wrapper)) wrapper = insertWrapper(block);
    render(wrapper, translation, elements);
    wrapper.classList.remove("dualtr-loading");
    setState(block, "done");
    reveal(wrapper);
  }

  // 번역문을 채운다. 모델이 돌려준 글을 HTML 로 해석하지 않는다:
  // 글자는 텍스트 노드로만 넣고, 링크·강조는 원문 요소를 (자식 없이) 복제해 그 안에 글자를 넣는다.
  function render(wrapper, translation, elements) {
    wrapper.textContent = "";
    const tree = elements ? parseTagged(translation, [...elements.keys()]) : null;
    if (!tree) {
      wrapper.textContent = elements ? stripTags(translation) : translation; // 표시가 깨졌으면 글자만
      return;
    }
    const build = (nodes, parent) => {
      for (const node of nodes) {
        if (node.text !== undefined) {
          parent.append(node.text);
        } else {
          const clone = elements.get(node.id).cloneNode(false);
          clone.removeAttribute("id"); // 같은 id 가 둘이 되지 않게
          build(node.children, clone);
          parent.appendChild(clone);
        }
      }
    };
    build(tree, wrapper);
  }

  // 번역문이 줄 수 제한(line-clamp)이나 고정 높이 상자에 잘려 안 보이면 그 제한을 푼다.
  // 끌 때 UNCLAMP 속성을 지우면 원래대로 돌아간다.
  function reveal(wrapper) {
    let el = wrapper.parentElement;
    for (let depth = 0; el && el !== document.body && depth < 6; depth++, el = el.parentElement) {
      const style = getComputedStyle(el);
      const clamped = style.webkitLineClamp && style.webkitLineClamp !== "none";
      if (!clamped && !/hidden|clip/.test(style.overflowY)) continue;
      const box = el.getBoundingClientRect();
      const shown = wrapper.getBoundingClientRect();
      const cutOff = shown.height < 2 || shown.bottom > box.bottom + 1;
      // 줄 수 제한은 항상 풀고, 그 밖의 상자는 작은 것(카드의 글 영역)만 푼다.
      // "더 보기"로 접어 둔 큰 영역까지 펼치지 않기 위해서다.
      if (cutOff && (clamped || box.height < config.rules.maxUnclampHeight)) {
        el.setAttribute(UNCLAMP, "");
        unclamped.add(el);
      }
    }
  }

  function markFailed(block) {
    removeWrapper(block);
    setState(block, "failed");
  }

  // ---------- 요청 보내기 ----------

  function flush() {
    flushTimer = null;
    waiting.sort((a, b) => a.top - b.top); // 위쪽 문단부터
    groups.push(...groupBlocks(waiting.splice(0), config.batch));
    pump();
  }

  function pump() {
    if (!active || paused || groups.length === 0 || inFlight >= config.batch.maxConcurrentRequests) return;
    const wait = lastStart + config.batch.intervalMs - Date.now();
    if (wait > 0) {
      if (!pumpTimer) {
        pumpTimer = setTimeout(() => {
          pumpTimer = null;
          pump();
        }, wait);
      }
      return;
    }
    // 먼저 묶인 차례가 아니라 지금 보고 있는 자리에 가까운 것부터: 빨리 내려가면 지나친 문단이 앞에 쌓여 있다.
    const placeOf = (items) => items.find(({ block }) => block.isConnected)?.block.getBoundingClientRect() ?? null;
    const [group] = groups.splice(nearestGroup(groups.map(placeOf), innerHeight), 1);
    const startedIn = generation;
    lastStart = Date.now();
    inFlight++;
    void send(group, startedIn).finally(() => {
      if (startedIn !== generation) return;
      inFlight--;
      pump();
    });
    pump();
  }

  async function send(group, startedIn) {
    const startedAfter = resumes;
    let reply;
    try {
      // 제목은 문맥으로만 쓰인다 (짧은 문단이 무엇에 관한 글인지 알고 번역되게).
      reply = await chrome.runtime.sendMessage({
        type: "dualtr:translate",
        texts: group.map((item) => item.source),
        title: document.title,
      });
    } catch {
      reply = {
        ok: false,
        error: { code: "EXTENSION_ERROR", message: t("errDisconnected") },
      };
    }
    if (startedIn !== generation) return; // 그 사이에 꺼졌다

    if (reply?.ok && reply.translations.length === group.length) {
      group.forEach((item, i) => {
        cache.set(item.source, reply.translations[i]);
        // 받는 사이에 '이 문단 번역'으로 지운 문단에는 다시 붙이지 않는다
        if (item.block.isConnected && item.block.getAttribute(STATE) !== "skipped") showTranslation(item, reply.translations[i]);
      });
    } else if (startedAfter !== resumes) {
      // '다시 시도'나 모델 변경으로 재개하기 전에 출발한 요청의 실패다. 지금 서버가 어떤지는 말해 주지
      // 않으므로 탭을 다시 멈추지 않고, 이 문단들만 지금 조건으로 다시 요청한다.
      group.forEach((item) => {
        removeWrapper(item.block);
        setState(item.block, "pending");
        intersection.observe(item.block);
      });
    } else {
      fail(group, reply?.error ?? { code: "UNKNOWN", message: t("errUnknown") });
    }
  }

  function fail(group, error) {
    group.forEach((item) => markFailed(item.block));
    if (error.code === "CANCELLED") return; // 차례를 기다리다 버려진 요청: 까닭은 이미 알렸다 (다시 시도하면 이 문단들도 다시 보낸다)
    // 빈 응답 한 건은 그 묶음만의 문제일 수 있다. 그 밖의 오류는 다음 요청도 같은 식으로 실패하므로
    // 이 탭의 모든 프레임을 멈춘다 (background 가 알린다).
    if (error.code === "BAD_RESPONSE") {
      if (IS_TOP) showToast(error.message);
      return;
    }
    pause(error.message);
    chrome.runtime.sendMessage({ type: "dualtr:failed", message: error.message }).catch(() => {});
  }

  // ---------- 문단 하나만 번역 ----------

  // 번역을 켜지 않은 채로 한 문단만 번역해 붙인다. 이미 번역문이 있으면 그것을 지운다.
  async function translateOne(element) {
    const block = element?.isConnected ? blockAt(element) : null;
    if (!block) return showToast(t("oneMissing"), null);
    if (wrappers.has(block)) return forgetBlock(block);
    if (!active) config = await chrome.runtime.sendMessage({ type: "dualtr:getConfig" }).catch(() => null);
    if (!config) return showToast(t("errDisconnected"), null);

    const root = block.getRootNode();
    if (!stylesApplied()) addStyles(document);
    if (root instanceof ShadowRoot && !(styleSheet && root.adoptedStyleSheets.includes(styleSheet))) addStyles(root);
    intersection?.unobserve(block);
    const text = normalize(block.innerText);
    const rich = toSource(block, text);
    const item = { block, text, source: rich?.source ?? text, elements: rich?.elements ?? null };
    const cached = cache.get(item.source);
    if (cached !== undefined) return showTranslation(item, cached);

    const wrapper = insertWrapper(block);
    setState(block, "loading");
    const reply = await chrome.runtime
      .sendMessage({ type: "dualtr:translate", texts: [item.source], title: document.title })
      .catch(() => ({ error: { message: t("errDisconnected") } }));
    if (wrappers.get(block) !== wrapper) return; // 그 사이에 번역을 껐거나 지웠다
    if (reply?.ok && reply.translations.length === 1) {
      cache.set(item.source, reply.translations[0]);
      showTranslation(item, reply.translations[0]);
    } else {
      forgetBlock(block);
      if (reply?.error?.code === "CANCELLED") return; // 탭의 번역이 오류로 멈추며 함께 버려졌다: 까닭은 이미 떠 있다
      showToast(reply?.error?.message ?? t("errUnknown"), () => translateOne(element));
    }
  }

  // 그 자리의 문단. 문단 사이의 빈 곳을 눌렀으면 글 전체가 든 상자가 잡히므로, 글자를 직접 담은 블록만 받는다.
  function blockAt(element) {
    const from = element.closest(".dualtr-wrapper")?.parentElement ?? element;
    if (closestComposed(from, `${EXCLUDE}, ${OWN}`)) return null;
    const displays = new Map();
    const block = nearestBlock(from, displays);
    if (!block) return null;
    let found = false;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement ?? shadowHost(node);
      if (!HAS_LETTER.test(node.nodeValue) || parent.closest(`${EXCLUDE}, ${OWN}`)) continue;
      if (nearestBlock(parent, displays) !== block) return null;
      found = true;
    }
    return found ? block : null;
  }

  // 켜져 있을 때는 상태를 남겨 둔다: 지우면 바로 다시 번역된다.
  function forgetBlock(block) {
    removeWrapper(block);
    if (active) return setState(block, "skipped");
    block.removeAttribute(STATE);
    tracked.delete(block);
  }

  // ---------- 멈춤 / 다시 시도 ----------

  function pause(message) {
    if (!paused) {
      paused = true;
      clearTimeout(flushTimer);
      flushTimer = null;
      [...waiting.splice(0), ...groups.splice(0).flat()].forEach((item) => markFailed(item.block));
    }
    if (IS_TOP) showToast(message);
  }

  function resume() {
    removeToast();
    paused = false;
    resumes++;
    for (const block of tracked) {
      if (block.getAttribute(STATE) !== "failed") continue;
      setState(block, "pending");
      intersection.observe(block);
    }
  }

  // ---------- 오류 안내 (맨 위 프레임에만 띄운다. 문단 하나를 번역할 때는 그 프레임에) ----------

  // onRetry: '다시 시도'를 눌렀을 때 할 일. null 이면 단추가 없다.
  function showToast(message, onRetry = retryAll) {
    removeToast();
    const toast = document.createElement("div");
    toast.className = "notranslate dualtr-toast";
    toast.setAttribute("translate", "no");
    toast.setAttribute("role", "alert");

    const text = document.createElement("span");
    text.className = "dualtr-toast-message";
    text.textContent = message;

    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "dualtr-retry";
    retry.textContent = t("retry");
    retry.addEventListener("click", () => {
      removeToast();
      onRetry();
    });

    const close = document.createElement("button");
    close.type = "button";
    close.className = "dualtr-close";
    close.textContent = "✕";
    close.setAttribute("aria-label", t("close"));
    close.addEventListener("click", removeToast);

    toast.append(text, ...(onRetry ? [retry] : []), close);
    document.body.appendChild(toast);
  }

  function retryAll() {
    resume();
    chrome.runtime.sendMessage({ type: "dualtr:retry" }).catch(() => {}); // 다른 프레임에도 알린다
  }

  function removeToast() {
    document.querySelectorAll(".dualtr-toast").forEach((el) => el.remove());
  }
})();
