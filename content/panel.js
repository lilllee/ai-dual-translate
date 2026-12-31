// 읽기 패널: 지금 보는 글의 요약·분석·인사이트를 페이지 오른쪽에 띄운다. 맨 위 프레임에서만 동작한다.
// 열라는 메시지(dualtr:read)를 받기 전에는 아무것도 하지 않는다.
// 패널은 Shadow DOM 안에 그려서 페이지의 스타일과 서로 섞이지 않는다.
(() => {
  if (globalThis.__dualtrPanelLoaded || window !== window.top) return;
  globalThis.__dualtrPanelLoaded = true;

  const { t } = globalThis.__dualtrI18n;
  const { shareText, keepRealQuotes, citedNumbers, quoteLink, noteKey } = globalThis.__dualtrNotes;
  const MODES = { summary: t("tabSummary"), analysis: t("tabAnalysis"), insight: t("tabInsight"), ask: t("tabAsk") };
  // "notes"(전에 읽은 글에 묻기)는 묻기 탭 안에 있는 또 하나의 대화다: 탭은 넷, 대화는 다섯.
  const KEYS = [...Object.keys(MODES), "notes"];
  const tabOf = (key) => (key === "notes" ? "ask" : key);
  const asks = (key) => tabOf(key) === "ask"; // 질문을 기다리는 대화 (저절로 만들지 않는다)
  const perMode = (make) => Object.fromEntries(KEYS.map((key) => [key, make()]));

  let config = null;
  let host = null; // 페이지에 붙인 요소 (그 안의 shadow root 에 패널이 있다)
  let ui = null; // 패널 안의 요소들
  let mode = "summary";
  let article = null; // 이 페이지에서 읽은 본문 { title, url, text, chars, totalChars, truncated }
  let reading = null; // 본문을 읽는 중이면 그 Promise
  // 모드마다 대화 하나: [{ role: "assistant" | "user", content, state: "streaming" | "done" | "error", error }]
  let threads = perMode(() => []);
  const ports = perMode(() => null); // 답을 받고 있는 연결
  let drawQueued = false;
  let pinned = false; // 방금 한 질문을 패널 위쪽에 붙들어 두는 중
  // 이 글을 Obsidian 에 남기는 일의 상태: { state: "idle" | "saving" | "saved" | "exists" | "error", … }
  let note = { state: "idle" };
  let memo = ""; // 이 글에 붙이는 내 메모 (남길 때 노트 맨 앞에 들어간다)
  const MEMO_MAX = 1000;
  let originState = "idle"; // 원래 글 읽기: "idle" | "reading" | "failed"
  let askScope = "ask"; // 묻기 탭에서 마지막으로 고른 쪽 ("ask" 이 글 | "notes" 전에 읽은 글)
  let savedBefore = null; // 이 글을 전에 남긴 적이 있으면 { same, date }
  let later = false; // 나중에 다시 볼 글로 표시해 남길지
  // 인사이트를 전에 읽은 글과 비교한 것: { entry: 어느 답의 것인지, asking: 기다리는 Promise, keywords, links }. 답을 다시 만들면 버려진다.
  let compared = null;
  let keepAsked = null; // 묻고 답한 것도 노트에 남길지. null 이면 아직 고르지 않았다: 묻기 탭에서는 남기고, 정리 탭에서는 남기지 않는다
  let quote = ""; // 글에서 골라 온 부분: 다음 질문에 붙는다 (묻기 탭)

  const isAt = (path) => location.origin + location.pathname === chrome.runtime.getURL(path);
  const pdfView = isAt("pdf/reader.html");
  const sideView = isAt("side/reader.html"); // 웹 글을 브라우저의 사이드 패널에서 읽을 때
  // 읽는 글이 있는 페이지. 보통은 이 문서이고(null), 사이드 패널에서는 side/reader.js 가 알려 주는 탭이다: { tabId, url, title }
  let page = null;
  const urlNow = () => page?.url ?? location.href;
  const titleNow = () => page?.title ?? document.title;
  if (pdfView) {
    let expired = false;
    globalThis.__dualtrPdfPanel = {
      async show(found, nextMode, selected = "") {
        config = await chrome.runtime.sendMessage({ type: "dualtr:getConfig" });
        if (expired) return;
        article = found;
        build();
        quote = selected;
        await select(KEYS.includes(nextMode) ? nextMode : "summary");
        focusPanel();
      },
      reset() {
        expired = true;
        forget();
        close();
      },
    };
  } else if (sideView) {
    globalThis.__dualtrSidePanel = {
      open(nextPage, nextMode, selected) {
        page = nextPage;
        return open(KEYS.includes(nextMode) ? nextMode : "summary", selected);
      },
      moved(nextPage) {
        page = nextPage;
        if (ui) drawMoved();
      },
    };
  } else {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message?.type !== "dualtr:read") return;
      void open(KEYS.includes(message.mode) ? message.mode : "summary", message.quote);
      sendResponse({ ok: true });
    });
  }

  // ---------- 열기 / 닫기 ----------

  async function open(nextMode, selected = "") {
    try {
      config ??= await chrome.runtime.sendMessage({ type: "dualtr:getConfig" });
    } catch {
      return; // 확장이 새로고침됐다. 페이지를 새로고침해야 한다.
    }
    // 같은 탭에서 다른 글로 넘어갔으면(주소가 바뀌었으면) 앞 글의 결과를 버린다.
    // 본문을 못 찾았던 페이지는 다시 읽어 본다 (그 사이에 글이 떴을 수 있다).
    if (article && (article.pageUrl !== urlNow() || article.missing || article.fromQuote)) forget();
    if (!host) build();
    if (selected) quote = selected;
    select(nextMode);
    focusPanel();
  }

  // 묻기 탭이면 바로 질문을 쓸 수 있게 질문 칸에 초점을 둔다. 본문을 읽는 동안에는 칸이 막혀 있어 패널에 둔다 (다 읽으면 select 가 옮긴다).
  function focusPanel() {
    if (!ui) return;
    (asks(mode) && !ui.question.disabled ? ui.question : ui.panel).focus({ preventScroll: true });
  }

  function close() {
    if (!host) return;
    host.remove();
    host = ui = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", swallowKey, true);
    window.removeEventListener("keypress", swallowKey, true);
    // 쓰고 있던 답은 계속 받는다: 다시 열면 이어서(또는 다 된 채로) 보인다.
  }

  function forget() {
    // 전에 읽은 글에 묻던 대화는 이 페이지의 글과 상관없으므로 둔다.
    for (const key of KEYS) if (key !== "notes") stop(key);
    article = reading = null;
    threads = { ...perMode(() => []), notes: threads.notes };
    note = { state: "idle" };
    memo = "";
    savedBefore = null;
    later = false;
    keepAsked = null;
    compared = null;
    quote = "";
    originState = "idle";
  }

  // ---------- 화면 만들기 ----------

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  }

  function addStyles(root) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(config.panelCss);
      root.adoptedStyleSheets = [sheet];
    } catch {
      root.append(el("style", { text: config.panelCss }));
    }
  }

  function build() {
    host = el("div", { class: "notranslate dualtr-panel-host", translate: "no" });
    // 페이지의 스타일이 이 요소에 닿아도 자리와 크기가 바뀌지 않게 한다.
    host.style.cssText =
      "all: initial !important; position: fixed !important; top: 0 !important; right: 0 !important;" +
      "bottom: 0 !important; max-width: 100% !important; z-index: 2147483647 !important; display: block !important;";
    const root = host.attachShadow({ mode: "open" });
    addStyles(root);

    ui = {
      tabs: {},
      model: el("span", { class: "model" }),
      title: el("p", { class: "title" }),
      meta: el("span", { class: "meta" }),
      originRead: el("button", { type: "button", class: "originread", text: t("originRead") }),
      originState: el("span", { class: "originstate", role: "status" }),
      origin: el("a", { class: "origin", target: "_blank", rel: "noopener noreferrer" }), // 소개 글이면 원래 글로 가는 링크
      body: el("details", { class: "body" }), // 읽은 본문: 무엇을 보고 답했는지 펼쳐 볼 수 있다
      bodyText: el("div", { class: "bodytext", tabindex: "0", role: "region", "aria-label": t("bodyShow") }),
      scroll: el("div", { class: "scroll" }),
      thread: el("div", { class: "thread", id: "reader-answer", role: "tabpanel", "aria-live": "polite" }),
      question: el("textarea", { rows: "1", placeholder: t("askPlaceholder"), "aria-label": t("askPlaceholder") }),
      ask: el("button", { type: "submit", class: "primary", text: t("ask") }),
      copy: el("button", { type: "button", class: "copy", text: t("copy") }),
      again: el("button", { type: "button", class: "again", text: t("regenerate") }),
    };

    const tabs = el("div", { class: "tabs", role: "tablist", "aria-label": t("panelLabel") });
    for (const [key, label] of Object.entries(MODES)) {
      ui.tabs[key] = el("button", {
        type: "button", role: "tab", id: `reader-${key}`, "data-mode": key, "aria-controls": ui.thread.id, text: label,
      });
      ui.tabs[key].addEventListener("click", () => select(key === "ask" ? askScope : key));
      tabs.append(ui.tabs[key]);
    }
    const closeButton = el("button", { type: "button", class: "close", "aria-label": t("close"), title: t("closeEsc"), text: "✕" });
    closeButton.addEventListener("click", dismiss);

    // 묻기 탭에서 무엇에 물을지: 이 글 | 전에 읽은 글
    ui.scopes = {};
    ui.scope = el("div", { class: "scope", role: "group", "aria-label": t("scopeLabel"), hidden: "" });
    for (const [key, label] of [["ask", t("scopePage")], ["notes", t("scopeNotes")]]) {
      ui.scopes[key] = el("button", { type: "button", "data-scope": key, text: label });
      ui.scopes[key].addEventListener("click", () => {
        select(key);
        focusPanel();
      });
      ui.scope.append(ui.scopes[key]);
    }

    ui.quoteText = el("span", { class: "quotetext" });
    const dropQuote = el("button", { type: "button", class: "quotedrop", "aria-label": t("askQuoteRemove"), title: t("askQuoteRemove"), text: "✕" });
    dropQuote.addEventListener("click", () => {
      quote = "";
      updateControls();
      ui.question.focus();
    });
    ui.quote = el("div", { class: "quote", hidden: "" }, ui.quoteText, dropQuote);

    const form = el("form", { class: "ask" }, ui.question, ui.ask);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      askMore();
    });
    ui.question.addEventListener("input", () => {
      fitQuestion();
      updateControls();
    });
    ui.copy.addEventListener("click", copyAnswer);
    ui.again.addEventListener("click", () => (ports[mode] ? stop(mode, { giveBack: true }) : restart()));

    ui.saved = el("p", { class: "savedbefore", role: "status", hidden: "" });
    const readNow = el("button", { type: "button", class: "movedread", text: t("movedRead") });
    readNow.addEventListener("click", () => open(mode));
    ui.moved = el("p", { class: "originrow", role: "status", hidden: "" }, t("movedOn"), readNow);
    ui.originRow = el("p", { class: "originrow" }, ui.origin, ui.originRead, ui.originState);
    ui.originRead.addEventListener("click", readOriginal);
    ui.body.append(el("summary", {}, ui.meta, el("span", { class: "peek", text: t("bodyShow") })), ui.bodyText);
    ui.body.addEventListener("toggle", fillBody);
    ui.scroll.append(el("div", { class: "source" }, ui.moved, ui.title, ui.saved, ui.originRow, ui.body), ui.thread);
    for (const type of ["wheel", "touchmove", "pointerdown"]) {
      ui.scroll.addEventListener(type, () => (pinned = false), { passive: true }); // 사용자가 직접 스크롤한다
    }
    ui.panel = el(
      "aside",
      { class: "panel", tabindex: "-1", "aria-label": t("panelLabel") },
      el("header", {}, tabs, ui.model, closeButton),
      ui.scroll,
      el("footer", {}, ui.scope, ui.quote, form, el("div", { class: "tools" }, ui.copy, ui.again)),
    );
    root.append(ui.panel);
    if (pdfView || sideView) {
      host.style.setProperty("width", "100%", "important");
      ui.panel.style.width = "100%";
    }
    document.documentElement.append(host);

    // 패널 안에서 누른 키가 페이지의 단축키로 새지 않게 한다 (페이지보다 먼저 받으려고 window 의 capture 단계).
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", swallowKey, true);
    window.addEventListener("keypress", swallowKey, true);
  }

  const inPanel = (event) => !!host && event.composedPath().includes(host);

  function swallowKey(event) {
    if (inPanel(event)) event.stopImmediatePropagation();
  }

  function onKey(event) {
    if (!inPanel(event)) return;
    event.stopImmediatePropagation(); // 이 뒤로는 패널 안의 리스너도 불리지 않으므로 키 처리는 여기서 한다
    // 탭 위에서는 방향키로 초점만 옮기고, Enter 나 Space 로 고른다: 탭을 고르면 모델에게 요청이 나가므로 지나가는 탭마다 고르지 않는다.
    const target = event.composedPath()[0];
    const focusedMode = target.dataset?.mode;
    const onTab = ui.tabs[focusedMode] === target;
    if (event.key === "Escape") {
      dismiss();
    } else if (onTab && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      select(focusedMode === "ask" ? askScope : focusedMode);
    } else if (onTab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const keys = Object.keys(MODES);
      const index = keys.indexOf(focusedMode);
      const step = event.key === "ArrowLeft" ? -1 : 1;
      const next = event.key === "Home" ? keys[0] : event.key === "End" ? keys.at(-1) : keys[(index + step + keys.length) % keys.length];
      ui.tabs[next].focus();
    } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing && target === ui.question) {
      event.preventDefault(); // Enter 로 묻기, Shift+Enter 로 줄바꿈
      askMore();
    }
  }

  function dismiss() {
    if (pdfView || sideView) window.close();
    else close();
  }

  function fitQuestion() {
    ui.question.style.height = "auto";
    const border = ui.question.offsetHeight - ui.question.clientHeight; // 높이는 테두리까지 포함한 값이다
    ui.question.style.height = `${Math.min(ui.question.scrollHeight + border, 120)}px`;
  }

  // ---------- 모드 고르기, 본문 읽기 ----------

  async function select(nextMode) {
    const switched = nextMode !== mode;
    if (switched) pinned = false;
    mode = nextMode;
    if (asks(mode)) askScope = mode;
    for (const [key, tab] of Object.entries(ui.tabs)) {
      tab.setAttribute("aria-selected", String(key === tabOf(mode)));
      tab.tabIndex = key === tabOf(mode) ? 0 : -1;
    }
    ui.scope.hidden = !asks(mode);
    for (const [key, button] of Object.entries(ui.scopes)) button.setAttribute("aria-pressed", String(key === mode));
    ui.thread.setAttribute("aria-labelledby", ui.tabs[tabOf(mode)].id);
    draw();
    if (switched) ui.scroll.scrollTop = 0; // 다른 답은 맨 위부터
    if (mode === "notes") return; // 이 페이지의 본문은 필요 없다

    if (!article) {
      const pageUrl = urlNow();
      reading ??= readArticle();
      let found = await reading;
      reading = null;
      // 본문을 못 찾은 페이지라도 고른 부분이 있으면 그것만으로 묻는다.
      if (!found && quote) found = { title: titleNow(), text: quote, chars: quote.length, totalChars: quote.length, truncated: false, fromQuote: true };
      if (urlNow() !== pageUrl) return sideView && host ? select(mode) : undefined; // 읽는 사이에 다른 글로 넘어갔다
      if (!article) {
        article = { ...(found ?? { missing: true }), pageUrl }; // pageUrl: 글이 iframe 안에 있어도 이 탭의 주소
        if (found) void lookUpSaved();
      }
      if (!host) return; // 읽는 사이에 닫았다
      draw();
      if (mode === "ask" && host.shadowRoot.activeElement === ui.panel) focusPanel();
    }
    if (!asks(mode) && !article.missing && threads[mode].length === 0) generate(mode); // 묻기는 질문을 기다린다
  }

  // 이미 남긴 글이면 알려 준다. 노트의 제목이나 메모는 받지 않는다: 패널은 웹 페이지 안에 있어서 페이지가 읽을 수 있다.
  async function lookUpSaved() {
    const { pageUrl, source } = article;
    const found = await ask({ type: "dualtr:findSaved", url: pageUrl, source });
    if (!found?.date || article?.pageUrl !== pageUrl) return;
    savedBefore = found;
    if (ui) drawOrigin();
  }

  // 본문을 읽는다. 글이 조금 늦게 뜨는 페이지(나중에 채우는 사이트, iframe 안의 글)가 있어 몇 번 더 읽어 본다.
  async function readArticle() {
    for (let attempt = 0; ; attempt++) {
      const found = await chrome.runtime.sendMessage({ type: "dualtr:extractArticle", tabId: page?.tabId }).catch(() => null);
      if (found?.text && found.chars >= config.reader.minChars) return found;
      if (attempt >= 3 || !host) return null;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }

  // 소개 글이면 원래 글까지 읽어 뒤에 잇고, 답을 다시 받는다. 다른 사이트를 여는 일이라 눌렀을 때만 한다.
  async function readOriginal() {
    const intro = article;
    if (!intro?.source || intro.original || originState === "reading") return;
    originState = "reading";
    drawOrigin();
    const found = await ask({ type: "dualtr:readOriginal", url: intro.source, tabId: page?.tabId });
    if (article !== intro) return; // 그 사이에 다른 글로 넘어갔다
    originState = found?.text ? "idle" : "failed";
    if (originState === "failed") {
      if (ui) drawOrigin();
      return;
    }
    const front = `${intro.text}\n\n---\n\n${t("originLink", { host: new URL(intro.source).hostname })}\n\n`;
    const text = front + found.text.slice(0, Math.max(0, config.reader.maxChars - front.length));
    const totalChars = front.length + found.totalChars;
    for (const key of KEYS) {
      if (key === "notes") continue;
      stop(key);
      threads[key] = []; // 소개 글만 보고 쓴 답이다
    }
    note = { state: "idle" };
    article = {
      ...intro, text, totalChars, chars: text.length, truncated: text.length < totalChars, original: true, introChars: front.length,
      author: intro.author || found.author, published: intro.published || found.published,
    };
    if (!ui) return;
    draw();
    if (!asks(mode)) generate(mode);
  }

  // ---------- 답 받기 ----------

  // fresh: 기억해 둔 답을 쓰지 않고 새로 받는다 ('다시 만들기').
  function generate(target, { fresh = false } = {}) {
    const thread = threads[target];
    const prior = thread.map((said) => ({ role: said.role, content: said.content, quote: said.quote }));
    const entry = { role: "assistant", content: "", state: "streaming" };
    thread.push(entry);

    const finish = (state, error, code) => {
      if (entry.state !== "streaming") return;
      entry.state = state;
      entry.error = error;
      entry.code = code;
      if (ports[target] === port) ports[target] = null;
      clearInterval(heartbeat);
      port?.disconnect();
      // 인사이트의 첫 답: 인용("기억할 문장")이 정말 원문에 있는지 맞춰 보고, 없는 것은 뺀다.
      // 모델이 지어낸 문장이 원문의 말처럼 화면과 노트에 남으면 안 된다. 다 온 뒤에 한 번만 한다 (쓰는 중에는 문장이 아직 덜 왔다).
      // 오류로 끊긴 답도 가린다: 온 데까지는 화면에 남고 복사할 수 있다.
      if (target === "insight" && thread[0] === entry && entry.content && article?.text) entry.content = keepRealQuotes(entry.content, article.text, { title: article.title });
      // 새로 받은 정리는 아직 노트에 없다: "남겼습니다"를 그대로 두면 이것까지 남은 줄 안다.
      if (state === "done" && target !== "notes") {
        const unsaved = (thread[0] === entry && !asks(target)) || keepsAsked();
        if (unsaved && note.state !== "saving") note = { state: "idle" };
        drawSaveBar(); // "묻고 답한 것도" 칸의 수도 바뀐다
      }
      // 다 쓴 글로 한 번 더 바꾼 뒤에 그린다 (쓰는 중에는 닫히지 않은 강조를 닫아서 보여 줬다).
      const redraw = () => target === mode && draw();
      if (entry.content) renderEntry(entry).then(redraw);
      else redraw();
    };

    let port = null;
    let heartbeat = 0;
    try {
      port = chrome.runtime.connect({ name: "dualtr:read" });
    } catch {
      finish("error", t("errReloaded"));
      return;
    }
    ports[target] = port;
    entry.stop = () => finish(entry.content ? "done" : "stopped");
    port.onMessage.addListener((message) => {
      if (message.type === "model") {
        entry.language = message.language;
        if (ui) {
          ui.model.textContent = message.model;
          ui.model.title = message.model;
        }
      } else if (message.type === "notes") {
        entry.notes = message.notes; // 읽은 노트들: 답이 든 번호를 글로 잇는다
        entry.total = message.total;
      } else if (message.type === "delta") {
        entry.content += message.text;
        if (target === mode) queueDraw();
      } else if (message.type === "replace") {
        entry.content = message.text; // 섞여 든 다른 나라 말을 고친 답
      } else if (message.type === "done") {
        entry.cached = !!message.cached; // 앞서 만든 답을 다시 보여 준 것
        finish("done");
        if (target === "insight" && thread[0] === entry && threads.insight === thread) void compareWithNotes(entry);
      } else if (message.type === "error") {
        finish("error", message.message, message.code);
      }
    });
    port.onDisconnect.addListener(() => finish("error", t("errPortClosed")));
    port.postMessage({
      type: "start",
      mode: target,
      article: target === "notes" ? null : { title: article.title, text: article.text, truncated: article.truncated, original: !!article.original },
      thread: prior,
      fresh,
    });
    // 브라우저는 확장의 백그라운드(service worker)를 30초쯤 조용하면 재운다. 모델이 첫 글자를 내기까지
    // 오래 걸리면(생각하는 모델, 긴 글) 그 사이에 잠들어 요청이 끊기므로, 받는 동안 주기적으로 깨워 둔다.
    heartbeat = setInterval(() => {
      try {
        port.postMessage({ type: "ping" });
      } catch {
        // 이미 끊겼다: onDisconnect 가 처리한다
      }
    }, 20000);
    if (target === mode) draw();
  }

  // giveBack: 한 글자도 받기 전에 멈춘 질문을 질문 칸에 돌려놓는다 (답 없는 질문이 남으면 이어 물을 수 없다).
  function stop(target, { giveBack = false } = {}) {
    const thread = threads[target];
    const last = thread.at(-1);
    if (!ports[target] || last?.state !== "streaming") return;
    last.stop();
    if (last.state === "stopped") {
      thread.pop(); // 한 글자도 받기 전에 멈췄다
      if (giveBack && ui && thread.at(-1)?.role === "user") {
        const asked = thread.pop();
        ui.question.value ||= asked.content;
        quote ||= asked.quote ?? "";
        fitQuestion();
      }
    }
    if (target === mode && host) draw();
  }

  // 처음부터 다시: 이 모드의 대화를 지우고 첫 답을 새로 받는다. 본문을 못 찾았던 페이지라면 본문부터 다시 읽는다.
  function restart() {
    if (article?.missing && mode !== "notes") {
      article = null;
      select(mode);
      return;
    }
    stop(mode);
    threads[mode] = [];
    if (asks(mode)) {
      draw();
      focusPanel();
      return;
    }
    note = { state: "idle" }; // 새 답은 아직 남기지 않았다
    if (article) generate(mode, { fresh: true });
  }

  // 실패한 답만 다시 받는다 (앞선 대화는 그대로).
  function retry() {
    const thread = threads[mode];
    if (thread.at(-1)?.state === "error") thread.pop();
    generate(mode);
  }

  function askMore() {
    const question = ui.question.value.trim();
    const selected = mode === "ask" ? quote : "";
    if ((!question && !selected) || !canAsk()) return;
    threads[mode].push({ role: "user", content: question, quote: selected, state: "done" });
    if (selected) quote = "";
    ui.question.value = "";
    fitQuestion();
    generate(mode);
    pinned = true;
    showQuestion();
  }

  // 방금 한 질문을 패널 위쪽에 둔다 (답은 그 아래로 자란다). 내용이 아직 짧으면 갈 수 있는 데까지만.
  function showQuestion() {
    const question = [...ui.thread.querySelectorAll(".question")].at(-1);
    if (!question) return;
    ui.scroll.scrollTop += question.getBoundingClientRect().top - ui.scroll.getBoundingClientRect().top - 12;
  }

  // 마지막 답이 다 온 뒤에만 이어 물을 수 있다. 묻기 탭은 질문부터 시작한다.
  function canAsk() {
    const last = threads[mode].at(-1);
    if (!last) return mode === "notes" || (mode === "ask" && !!article && !article.missing);
    return last.role === "assistant" && last.state === "done";
  }

  async function copyAnswer() {
    const answer = threads[mode].findLast((entry) => entry.role === "assistant" && entry.content)?.content;
    if (!answer) return;
    await copyText(answer);
    ui.copy.textContent = t("copied");
    setTimeout(() => ui && (ui.copy.textContent = t("copy")), 1500);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // http 페이지 등 clipboard API 를 쓸 수 없는 곳
      const box = el("textarea", { "aria-hidden": "true" });
      box.value = text;
      box.style.cssText = "position: fixed; opacity: 0; pointer-events: none;";
      ui.panel.append(box);
      box.select();
      document.execCommand("copy");
      box.remove();
    }
  }

  // ---------- 전에 읽은 글과 비교 (인사이트 탭) ----------

  // 인사이트가 다 오면, 태그가 겹치는 노트와 견주어 같은 말·다른 말을 하는 글을 찾는다. 폴더를 고르지 않았거나 설정에서 껐으면 아무 일도 없다.
  async function compareWithNotes(entry) {
    const { pageUrl, source, title } = article;
    const mine = (compared = { entry, keywords: null, links: [] });
    mine.asking = askLong({ type: "dualtr:compare", url: pageUrl, source, title, insight: entry.content });
    const found = await mine.asking;
    mine.asking = null;
    mine.keywords = found?.keywords ?? null;
    mine.links = found?.links ?? [];
    if (!ui || compared !== mine || mode !== "insight" || mine.links.length === 0) return;
    // 단추 줄 위에 끼워 넣기만 한다: 통째로 다시 그리면 읽으며 골라 둔 글이 풀린다.
    const bar = ui.thread.querySelector(".savebar");
    if (bar) bar.before(comparedList());
    else draw();
  }

  // 비교한 것을 인사이트 바로 아래에 보인다. 이어지는 글이 없으면 아무것도 보이지 않는다.
  // 닫힌 Shadow DOM 안에 그린다: 패널은 페이지의 스크립트가 들여다볼 수 있는데, 이것은 누르지 않아도 뜨는, 내가 전에 읽은 글의 제목이다.
  function comparedList() {
    const links = compared?.entry === threads.insight[0] ? compared.links : [];
    if (links.length === 0) return "";
    const items = links.map(({ title, url, date, kind, why }) =>
      el("li", {}, el("p", { class: "comparedto" }, noteLink(title, url), el("span", { class: "relatedwhy", text: date })), el("p", {}, el("b", { text: COMPARED[kind] }), ` ${why}`)),
    );
    const box = el("div", { class: "compared" });
    const root = box.attachShadow({ mode: "closed" });
    addStyles(root);
    root.append(el("section", { class: "related" }, el("p", { class: "relatedhead comparedhead", text: t("comparedTitle") }), el("ul", {}, ...items)));
    return box;
  }
  const COMPARED = { same: t("comparedSame"), differs: t("comparedDiffers"), adds: t("comparedAdds") };

  // ---------- 남기기 · 공유용 복사 (요약 · 분석 · 인사이트 탭) ----------

  // 단추 줄은 그 탭의 첫 답이 다 온 뒤에만 붙는다.
  function firstAnswer(key) {
    const first = threads[key][0];
    return (first?.role === "assistant" && first.state === "done" && first.content?.trim()) || null;
  }

  // 노트에 남길 정리: 지금까지 받아 둔 첫 답을 모두. 나중에 다시 볼 것(인사이트)을 앞에 둔다.
  const answersToSave = () => ["insight", "summary", "analysis"].map(firstAnswer).filter(Boolean).join("\n\n");

  // 이 글에 묻고 답한 것 (다 온 답만): 정리 아래에서 이어 물은 것과 묻기 탭에서 물은 것.
  const askedPairs = () =>
    ["insight", "summary", "analysis", "ask"].flatMap((key) =>
      threads[key].flatMap((said, index, all) => {
        const answer = all[index + 1];
        return said.role === "user" && answer?.state === "done" && answer.content ? [{ question: said.content, quote: said.quote ?? "", answer: answer.content }] : [];
      }),
    );
  const keepsAsked = () => askedPairs().length > 0 && (keepAsked ?? mode === "ask");
  const canSave = () => !!answersToSave() || keepsAsked();

  // 묻기 탭: 답을 하나라도 받았고 쓰는 중이 아닐 때. 고른 글만으로 물은 페이지는 본문이 없으므로 노트로 남기지 않는다.
  const askBarReady = () => mode === "ask" && !!article.pageUrl && !article.fromQuote && threads.ask.at(-1)?.state === "done" && threads.ask.length > 1;

  function saveBar() {
    const save = el("button", { type: "button", class: "save primary", text: t("noteSave") });
    save.disabled = note.state === "saving" || !canSave(); // 두 번 눌러도 요청은 하나
    save.addEventListener("click", () => saveNote(false));
    const share = el("button", { type: "button", class: "share", text: t("shareCopy") });
    share.addEventListener("click", () => copyShare(share));
    // 내 생각 한 줄: 모델이 뽑은 것만 있는 노트보다 다시 볼 까닭이 생긴다. 적지 않아도 된다.
    const box = el("textarea", { class: "memo", rows: "2", maxlength: String(MEMO_MAX), placeholder: t("memoPlaceholder"), "aria-label": t("memoPlaceholder") });
    box.value = memo;
    box.addEventListener("input", () => (memo = box.value));
    const bar = el(
      "div",
      { class: "savebar" },
      box,
      askedChoice(),
      laterChoice(),
      el("div", { class: "saveactions" }, save, mode === "ask" ? "" : share),
      el("p", { class: "savestate", role: "status", text: noteStatus() }),
    );
    // 비교해서 바로 위에 보인 글은 다시 적지 않는다.
    const related = note.state === "saved" ? note.related.filter((entry) => !(mode === "insight" && entry.why)) : [];
    if (related.length > 0) bar.append(relatedList(related));
    const action = noteAction();
    if (action) {
      const button = el("button", { type: "button", class: "saveaction", text: action.label });
      button.addEventListener("click", action.run);
      bar.append(button);
    }
    return bar;
  }

  // "묻고 답한 것도 남기기" 칸. 묻고 답한 것이 없으면 보이지 않는다.
  function askedChoice() {
    const count = askedPairs().length;
    if (count === 0) return "";
    const check = el("input", { type: "checkbox", class: "keepasked" });
    check.checked = keepsAsked();
    check.addEventListener("change", () => {
      keepAsked = check.checked;
      ui.thread.querySelector(".savebar .save").disabled = note.state === "saving" || !canSave();
    });
    return el("label", { class: "choice askedchoice" }, check, t("noteAsked", { count }));
  }

  function laterChoice() {
    const check = el("input", { type: "checkbox", class: "later" });
    check.checked = later;
    check.addEventListener("change", () => (later = check.checked));
    return el("label", { class: "choice" }, check, t("noteLater"));
  }

  // 방금 남긴 글과 태그가 겹치는, 전에 읽은 글. 누르면 그 글의 원문이 새 탭에 열린다 (잊고 있던 글을 다시 보게).
  function relatedList(related) {
    const items = related.map((entry) => {
      const title = noteLink(entry.title, entry.url);
      const why = [entry.date, entry.shared.join(", ")].filter(Boolean).join("  ");
      return el("li", {}, title, el("span", { class: "relatedwhy", text: why }));
    });
    return el("div", { class: "related" }, el("p", { class: "relatedhead", text: t("noteRelated") }), el("ul", {}, ...items));
  }

  // 노트의 제목. 주소는 노트의 머리말에서 읽은 것이다: http(s) 가 아니면 링크로 만들지 않는다.
  function noteLink(title, url) {
    return /^https?:\/\//i.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: title }) : el("span", { text: title });
  }

  // 폴더를 고르거나 권한을 허용하는 일은 설정 화면에서만 할 수 있다.
  const NEEDS_SETTINGS = ["NO_FOLDER", "NEEDS_PERMISSION", "FOLDER_MISSING"];

  function noteStatus() {
    if (note.state === "saving") return t("noteSaving");
    if (note.state === "exists") return t("noteExists", { file: note.file });
    if (note.state === "saved") {
      let second = "";
      if (note.keywords.length > 0) second = t("noteKeywords", { keywords: note.keywords.join(", ") });
      else if (note.keywordsFailed) second = t("noteNoKeywords");
      return [t("noteSaved", { file: note.file }), second].filter(Boolean).join("\n");
    }
    if (note.state !== "error") return "";
    if (note.code === "NO_FOLDER") return t("noteNoFolder");
    if (note.code === "NEEDS_PERMISSION") return t("noteNeedsPermission");
    if (note.code === "FOLDER_MISSING") return t("noteFolderMissing");
    if (note.code === "RELOADED") return t("noteFailed", { reason: t("errReloaded") });
    return t("noteFailed", { reason: note.message || t("errPortClosed") });
  }

  // 상태 아래의 단추: 무엇을 하면 되는지.
  function noteAction() {
    // 사용자가 Obsidian 에서 그 노트를 고쳐 썼을 수 있다: 덮어쓰기는 눌러야만 한다.
    if (note.state === "exists") return { label: t("noteOverwrite"), run: () => saveNote(true) };
    if (note.state !== "error") return null;
    if (note.code === "RELOADED") return null; // 다시 눌러도 소용없다: 페이지를 새로고침해야 한다
    if (NEEDS_SETTINGS.includes(note.code)) return { label: t("openSettings"), run: openSettings };
    return { label: t("retry"), run: () => saveNote(note.overwrite) };
  }

  // 백그라운드에 말을 건다. 답을 못 받으면 null, 확장이 새로고침되어 이 탭의 패널이 옛것이 되었으면 { reloaded: true }.
  // 확장이 새로고침된 뒤의 sendMessage 는 거부(reject)가 아니라 그 자리에서 던진다: .catch 로는 받지 못한다.
  async function ask(message) {
    try {
      return (await chrome.runtime.sendMessage(message)) ?? null;
    } catch {
      return chrome.runtime?.id ? null : { reloaded: true };
    }
  }

  // 모델이 답할 때까지 기다리는 부탁. 그동안 백그라운드(service worker)가 잠들지 않게 깨워 둔다 (답 받을 때와 같은 까닭).
  async function askLong(message) {
    const heartbeat = setInterval(() => ask({ type: "dualtr:ping" }), 20000);
    try {
      return await ask(message);
    } finally {
      clearInterval(heartbeat);
    }
  }

  async function openSettings() {
    if (!(await ask({ type: "dualtr:openOptions" }))?.reloaded) return;
    note = { state: "error", code: "RELOADED" };
    drawSaveBar();
  }

  function drawSaveBar() {
    if (mode === "notes") return;
    const typing = memoCursor();
    ui?.thread.querySelector(".savebar")?.replaceWith(saveBar());
    restoreMemoCursor(typing);
  }

  // 단추 줄은 통째로 다시 그린다: 메모를 쓰던 중이었으면 쓰던 자리로 돌아간다.
  function memoCursor() {
    const box = ui?.thread.querySelector(".memo");
    return box && host.shadowRoot.activeElement === box ? [box.selectionStart, box.selectionEnd] : null;
  }

  function restoreMemoCursor(at) {
    const box = at && ui?.thread.querySelector(".memo");
    if (!box) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(...at);
  }

  async function saveNote(overwrite) {
    const insight = answersToSave();
    if (note.state === "saving" || !article || !canSave()) return;
    const asked = keepsAsked() ? askedPairs() : [];
    const mine = (note = { state: "saving" });
    drawSaveBar();
    const { title, text, truncated, chars, totalChars, pageUrl, source, author, published, introChars } = article;
    const message = { type: "dualtr:saveNote", url: pageUrl, article: { title, text, truncated, chars, totalChars, source, author, published, introChars, quoteLinks: !pdfView }, insight, asked, memo, later, overwrite };
    // 전에 읽은 글과 비교하면서 받아 둔 키워드와 이어지는 글을 함께 남긴다. 비교하는 중이면 기다린다: 같은 키워드를 두 번 묻지 않는다.
    const linked = compared?.entry === threads.insight[0] ? compared : null;
    await linked?.asking;
    if (note !== mine) return;
    const result = await askLong(linked?.keywords ? { ...message, keywords: linked.keywords, links: linked.links } : message);
    if (note !== mine) return; // 그 사이에 다른 글로 넘어갔거나 답을 다시 만들었다
    if (result?.ok) note = { state: "saved", file: result.file, keywords: result.keywords ?? [], keywordsFailed: !!result.keywordsFailed, related: result.related ?? [] };
    else if (result?.code === "EXISTS") note = { state: "exists", file: result.file };
    else if (result?.reloaded) note = { state: "error", code: "RELOADED" };
    else note = { state: "error", code: result?.code, message: result?.message, overwrite };
    drawSaveBar();
  }

  // 팀즈·카톡에 붙여 넣을 글: 제목, (내 메모), 한 줄, 주소.
  async function copyShare(button) {
    const insight = firstAnswer(mode);
    if (!insight || !article) return;
    await copyText(shareText({ title: article.title, url: article.pageUrl, insight, memo }));
    button.textContent = t("copied");
    setTimeout(() => button.isConnected && (button.textContent = t("shareCopy")), 1500);
  }

  // ---------- 그리기 ----------

  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(async () => {
      drawQueued = false;
      const entry = threads[mode].at(-1);
      if (!host || entry?.role !== "assistant") return;
      await renderEntry(entry);
      if (host && threads[mode].at(-1) === entry) drawLast(); // 그 사이에 탭을 바꾸거나 새로 물었으면 그리지 않는다
    });
  }

  // 답(Markdown)을 HTML 로 바꿔 entry.html 에 둔다. 변환은 백그라운드가 한다: 웹 페이지 안에서는 그 페이지의
  // 보안 정책이 변환기(WebAssembly)를 막는 곳이 있다. 바꾸는 사이에 글이 더 왔으면 한 번 더 바꾼다.
  function renderEntry(entry) {
    const streaming = () => entry.state === "streaming";
    entry.rendering ??= (async () => {
      do {
        const source = entry.content;
        const incomplete = streaming(); // 쓰는 중이면 닫히지 않은 강조·코드를 닫아서 보여 준다
        const reply = await chrome.runtime.sendMessage({ type: "dualtr:renderMarkdown", source, incomplete }).catch(() => null);
        entry.html = reply?.html ?? null; // null: 바꾸지 못했다 → 글자 그대로 보여 준다
        entry.rendered = { source, incomplete };
      } while (entry.rendered.source !== entry.content || entry.rendered.incomplete !== streaming());
      entry.rendering = null;
    })();
    return entry.rendering;
  }

  // 본문은 펼쳤을 때만 넣는다 (긴 글은 12만 자다). 글자로만 넣으므로 웹 페이지의 글이 패널 안에서 HTML 로 읽히지 않는다.
  function fillBody() {
    if (!ui) return;
    const text = ui.body.open ? (article?.text ?? "") : "";
    if (ui.bodyText.textContent !== text) ui.bodyText.textContent = text;
  }

  // 원래 글의 주소는 웹 페이지에서 온 것이다: http(s) 가 아니면 보이지 않는다.
  // 사이드 패널은 탭이 다른 글로 넘어가도 남아 있다: 지금 보이는 답이 앞의 글에 대한 것임을 알리고, 누르면 새 글을 읽는다.
  function drawMoved() {
    ui.moved.hidden = !sideView || mode === "notes" || !article || noteKey(article.pageUrl) === noteKey(urlNow());
  }

  function drawOrigin() {
    drawMoved();
    ui.saved.hidden = mode === "notes" || !savedBefore;
    if (savedBefore) ui.saved.textContent = savedBefore.same ? t("noteSavedBefore", { date: savedBefore.date }) : t("noteSavedOther", { date: savedBefore.date });
    const url = mode !== "notes" && /^https?:\/\//i.test(article?.source ?? "") ? article.source : "";
    ui.originRow.hidden = !url;
    if (!url) return;
    ui.origin.href = url;
    ui.originRead.hidden = !!article.original || originState === "reading";
    ui.originState.textContent = article.original ? t("originDone") : originState === "reading" ? t("originReading") : originState === "failed" ? t("originFailed") : "";
    ui.origin.textContent = t("originLink", { host: new URL(url).hostname.replace(/^www\./, "") });
  }

  function draw() {
    if (!host) return;
    const readingAt = ui.scroll.scrollTop; // 다시 그려도 읽던 자리는 그대로
    const typing = memoCursor();
    ui.thread.textContent = "";
    ui.body.hidden = mode === "notes" || !article || !!article.missing;
    if (ui.body.hidden) ui.body.open = false;
    drawOrigin();

    if (mode === "notes") {
      ui.title.textContent = t("notesTitle");
      if (threads.notes.length === 0) ui.thread.append(el("p", { class: "hint", text: t("notesHint") }));
      ui.thread.append(...threads.notes.map(entryNode));
    } else if (!article) {
      ui.title.textContent = titleNow();
      ui.meta.textContent = "";
      ui.thread.append(el("p", { class: "status", text: t("reading") }));
    } else if (article.missing) {
      ui.title.textContent = titleNow();
      ui.meta.textContent = "";
      ui.thread.append(
        el("p", { class: "empty", text: t("noArticle") }),
        el("p", { class: "hint", text: t("noArticleHint") }),
      );
    } else {
      ui.title.textContent = article.title || titleNow();
      ui.meta.textContent = article.truncated
        ? t("metaTruncated", { chars: article.chars.toLocaleString(), total: article.totalChars.toLocaleString() })
        : t("metaChars", { chars: article.chars.toLocaleString() });
      if (article.pageInfo) ui.meta.textContent = article.pageInfo + " · " + ui.meta.textContent;
      fillBody();
      if (mode === "ask" && threads.ask.length === 0) ui.thread.append(el("p", { class: "hint", text: t("askHint") }));
      threads[mode].forEach((entry, index) => {
        ui.thread.append(entryNode(entry));
        if (index === 0 && mode === "insight") ui.thread.append(comparedList());
        if (index === 0 && !asks(mode) && article.pageUrl && firstAnswer(mode)) ui.thread.append(saveBar());
      });
      if (askBarReady()) ui.thread.append(saveBar());
    }
    restoreMemoCursor(typing);
    ui.scroll.scrollTop = readingAt;
    updateControls();
  }

  // 답이 조각조각 올 때는 마지막 답만 다시 그린다.
  function drawLast() {
    const entry = threads[mode].at(-1);
    const node = ui.thread.lastElementChild;
    if (!entry || !node || entry.role !== "assistant" || !node.classList.contains("answer")) return draw(); // 마지막이 단추 줄이면 통째로 다시 그린다
    // 읽는 자리는 건드리지 않는다: 첫 답은 맨 위부터 읽으면 되고, 따라 내려가면 읽던 줄을 놓친다.
    // 이어 물은 뒤에만, 손으로 스크롤하기 전까지 그 질문이 위쪽에 오게 맞춘다.
    node.replaceWith(entryNode(entry));
    if (pinned) showQuestion();
  }

  function entryNode(entry) {
    if (entry.role === "user") {
      const asked = el("p", { class: "question" });
      if (entry.quote) asked.append(el("span", { class: "quoted", text: entry.quote }));
      asked.append(entry.content || t("askExplain"));
      return asked;
    }

    const node = el("div", { class: "answer", "data-state": entry.state });
    if (entry.language) node.lang = entry.language; // 언어마다 줄을 꺾는 방식과 글꼴이 다르다 (panel.css)
    if (entry.content && entry.html != null) fill(node, entry.html);
    else if (entry.content && entry.rendered) node.append(el("p", { class: "plain", text: entry.content })); // 바꾸지 못했다
    else if (entry.state === "streaming") node.append(el("p", { class: "status", text: t("writing") }));

    if (entry === threads.insight[0] && entry.state === "done" && article?.text && !pdfView) addJumps(node);

    // 같은 글을 다시 열어 앞서 만든 답을 보여 준 경우: 새 답이 아님을 알리고, 새로 받는 방법을 알려 준다.
    if (entry.cached && entry.state === "done") node.append(el("p", { class: "cached", text: t("cachedAnswer") }));

    if (entry.notes && entry.state === "done" && entry.content) node.append(citedList(entry));

    if (entry.state === "error") {
      const retryButton = el("button", { type: "button", class: "retry", text: t("retry") });
      retryButton.addEventListener("click", retry);
      const box = el("div", { class: "error", role: "alert" }, el("p", { text: entry.error }), retryButton);
      if (NEEDS_SETTINGS.includes(entry.code)) {
        const settingsButton = el("button", { type: "button", class: "opensettings", text: t("openSettings") });
        settingsButton.addEventListener("click", () => ask({ type: "dualtr:openOptions" }));
        box.append(" ", settingsButton);
      }
      node.append(box);
    }
    return node;
  }

  // 인사이트의 인용마다 "원문에서 보기": 이 페이지면 그 자리로 옮기고, 이어 읽은 원래 글이면 그 글을 새 탭에 연다.
  function addJumps(node) {
    for (const block of node.querySelectorAll("blockquote")) {
      const quote = block.firstElementChild?.textContent ?? "";
      const link = quoteLink(quote, { ...article, url: article.pageUrl });
      if (!link) continue;
      if (link.inOriginal) {
        block.append(el("a", { class: "jump", href: link.href, target: "_blank", rel: "noopener noreferrer", text: t("quoteShow") }));
        continue;
      }
      const button = el("button", { type: "button", class: "jump", text: t("quoteShow") });
      button.addEventListener("click", async () => {
        const shown = await ask({ type: "dualtr:showQuote", quote, tabId: page?.tabId });
        if (shown !== true) button.textContent = t("quoteMissing"); // 그 사이에 페이지가 글을 바꿨다
      });
      block.append(button);
    }
  }

  // 전에 읽은 글로 답했을 때: 답이 번호로 든 글들. 누르면 그 글의 원문이 새 탭에 열린다.
  function citedList({ content, notes, total }) {
    const items = citedNumbers(content, notes.length).map((n) => {
      const { title, date, url } = notes[n - 1];
      return el("li", {}, `[${n}] `, noteLink(title, url), el("span", { class: "relatedwhy", text: date }));
    });
    const count = notes.length < total ? t("notesReadSome", { count: notes.length, total }) : t("notesRead", { count: notes.length });
    return el("div", { class: "related" }, ...(items.length > 0 ? [el("p", { class: "relatedhead", text: t("notesCited") }), el("ul", {}, ...items)] : []), el("p", { class: "relatedwhy", text: count }));
  }

  // ---------- 답의 HTML 을 화면으로 옮기기 ----------
  // 모델이 쓴 글은 믿을 수 없다 (요약한 글 안에 숨은 지시가 있을 수 있다). 그래서 변환된 HTML 을 그대로
  // 넣지 않는다: 실행되지 않는 문서로 읽은 뒤, 아래에 적은 요소만 새로 만들고 글자를 옮긴다.
  // 속성은 여기서 직접 정한 것만 붙는다 (링크 주소, 표 정렬, 체크 상자, 목록 시작 번호).

  // 모델의 "## 제목"이 패널에서 가장 큰 제목이다 → 한 단계씩 낮춰 그린다.
  const HEADINGS = { h1: "h3", h2: "h3", h3: "h4", h4: "h4", h5: "h4", h6: "h4" };
  const KEPT = new Set([
    "p", "ul", "ol", "li", "strong", "b", "em", "i", "del", "s", "code", "pre", "blockquote", "hr", "br",
    "table", "thead", "tbody", "tr", "th", "td", "sup", "sub",
  ]);
  const ALIGNS = new Set(["left", "center", "right"]);

  function fill(node, html) {
    copy(new DOMParser().parseFromString(html, "text/html").body, node);
  }

  function copy(from, to) {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        to.append(node.nodeValue);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const name = node.localName;

      if (name === "script" || name === "style") continue;
      if (name === "img") {
        to.append(node.getAttribute("alt") ?? ""); // 그림은 불러오지 않는다 (읽었다는 사실이 밖으로 나간다)
        continue;
      }
      if (name === "input") {
        if (node.getAttribute("type") !== "checkbox") continue;
        const box = el("input", { type: "checkbox", disabled: "" }); // 체크 목록: 보기만 하는 상자
        box.checked = node.hasAttribute("checked");
        to.append(box);
        continue;
      }
      if (name === "a") {
        const href = node.getAttribute("href") ?? "";
        if (!/^https?:\/\//i.test(href)) {
          copy(node, to); // javascript: 같은 주소는 링크로 만들지 않고 글자만
          continue;
        }
        const link = el("a", { href, target: "_blank", rel: "noopener noreferrer" });
        copy(node, link);
        to.append(link);
        continue;
      }

      const tag = HEADINGS[name] ?? (KEPT.has(name) ? name : null);
      if (!tag) {
        copy(node, to); // 모르는 요소: 껍데기는 버리고 안의 글만
        continue;
      }
      const child = document.createElement(tag);
      if (tag === "ol" && Number(node.getAttribute("start")) > 1) child.start = Number(node.getAttribute("start"));
      if ((tag === "th" || tag === "td") && ALIGNS.has(node.getAttribute("align"))) child.style.textAlign = node.getAttribute("align");
      copy(node, child);
      // 넓은 표는 패널 안에서 옆으로 밀어 본다.
      to.append(tag === "table" ? el("div", { class: "table" }, child) : child);
    }
  }


  function updateControls() {
    const thread = threads[mode];
    const streaming = !!ports[mode];
    const ready = mode === "notes" || (!!article && !article.missing);
    const selected = mode === "ask" && ready ? quote : "";
    ui.again.textContent = streaming ? t("stop") : !ready && article?.missing ? t("reread") : asks(mode) ? t("askClear") : t("regenerate");
    ui.again.disabled = (!article && !ready) || (ready && asks(mode) && thread.length === 0); // 본문을 읽는 중, 비울 대화가 없다
    ui.quote.hidden = !selected;
    ui.quoteText.textContent = selected;
    ui.question.placeholder = mode === "notes" ? t("notesPlaceholder") : selected ? t("askQuotePlaceholder") : t("askPlaceholder");
    ui.copy.disabled = !thread.some((entry) => entry.role === "assistant" && entry.content);
    ui.question.disabled = !ready;
    ui.ask.disabled = !canAsk() || !(ui.question.value.trim() || selected);
  }
})();
