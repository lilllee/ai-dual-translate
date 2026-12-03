// 읽기 패널: 지금 보는 글의 요약·분석을 페이지 오른쪽에 띄운다. 맨 위 프레임에서만 동작한다.
// 열라는 메시지(dualtr:read)를 받기 전에는 아무것도 하지 않는다.
// 패널은 Shadow DOM 안에 그려서 페이지의 스타일과 서로 섞이지 않는다.
(() => {
  if (globalThis.__dualtrPanelLoaded || window !== window.top) return;
  globalThis.__dualtrPanelLoaded = true;

  const { parseMarkdown } = globalThis.__dualtrMarkdown;
  const MODES = { summary: "요약", analysis: "분석" };

  let config = null;
  let host = null; // 페이지에 붙인 요소 (그 안의 shadow root 에 패널이 있다)
  let ui = null; // 패널 안의 요소들
  let mode = "summary";
  let article = null; // 이 페이지에서 읽은 본문 { title, url, text, chars, totalChars, truncated }
  let reading = null; // 본문을 읽는 중이면 그 Promise
  // 모드마다 대화 하나: [{ role: "assistant" | "user", content, state: "streaming" | "done" | "error", error }]
  let threads = { summary: [], analysis: [] };
  const ports = { summary: null, analysis: null }; // 답을 받고 있는 연결
  let drawQueued = false;
  let pinned = false; // 방금 한 질문을 패널 위쪽에 붙들어 두는 중

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "dualtr:read") return;
    open(message.mode in MODES ? message.mode : "summary");
    sendResponse({ ok: true });
  });

  // ---------- 열기 / 닫기 ----------

  async function open(nextMode) {
    try {
      config ??= await chrome.runtime.sendMessage({ type: "dualtr:getConfig" });
    } catch {
      return; // 확장이 새로고침됐다. 페이지를 새로고침해야 한다.
    }
    // 같은 탭에서 다른 글로 넘어갔으면(주소가 바뀌었으면) 앞 글의 결과를 버린다.
    // 본문을 못 찾았던 페이지는 다시 읽어 본다 (그 사이에 글이 떴을 수 있다).
    if (article && (article.pageUrl !== location.href || article.missing)) forget();
    if (!host) build();
    select(nextMode);
    ui.panel.focus({ preventScroll: true });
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
    for (const key of Object.keys(ports)) stop(key);
    article = reading = null;
    threads = { summary: [], analysis: [] };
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

  function build() {
    host = el("div", { class: "notranslate dualtr-panel-host", translate: "no" });
    // 페이지의 스타일이 이 요소에 닿아도 자리와 크기가 바뀌지 않게 한다.
    host.style.cssText =
      "all: initial !important; position: fixed !important; top: 0 !important; right: 0 !important;" +
      "bottom: 0 !important; z-index: 2147483647 !important; display: block !important;";
    const root = host.attachShadow({ mode: "open" });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(config.panelCss);
      root.adoptedStyleSheets = [sheet];
    } catch {
      root.append(el("style", { text: config.panelCss }));
    }

    ui = {
      tabs: {},
      model: el("span", { class: "model" }),
      title: el("p", { class: "title" }),
      meta: el("p", { class: "meta" }),
      scroll: el("div", { class: "scroll" }),
      thread: el("div", { class: "thread", "aria-live": "polite" }),
      question: el("textarea", { rows: "1", placeholder: "이 글에 대해 더 묻기", "aria-label": "이 글에 대해 더 묻기" }),
      ask: el("button", { type: "submit", class: "primary", text: "묻기" }),
      copy: el("button", { type: "button", class: "copy", text: "답 복사" }),
      again: el("button", { type: "button", class: "again", text: "다시 만들기" }),
    };

    const tabs = el("div", { class: "tabs", role: "tablist" });
    for (const [key, label] of Object.entries(MODES)) {
      ui.tabs[key] = el("button", { type: "button", role: "tab", "data-mode": key, text: label });
      ui.tabs[key].addEventListener("click", () => select(key));
      tabs.append(ui.tabs[key]);
    }
    const closeButton = el("button", { type: "button", class: "close", "aria-label": "닫기", title: "닫기 (Esc)", text: "✕" });
    closeButton.addEventListener("click", close);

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
    ui.again.addEventListener("click", () => (ports[mode] ? stop(mode) : restart()));

    ui.scroll.append(el("div", { class: "source" }, ui.title, ui.meta), ui.thread);
    for (const type of ["wheel", "touchmove", "pointerdown"]) {
      ui.scroll.addEventListener(type, () => (pinned = false), { passive: true }); // 사용자가 직접 스크롤한다
    }
    ui.panel = el(
      "aside",
      { class: "panel", tabindex: "-1", "aria-label": "글 요약 · 분석" },
      el("header", {}, tabs, ui.model, closeButton),
      ui.scroll,
      el("footer", {}, form, el("div", { class: "tools" }, ui.copy, ui.again)),
    );
    root.append(ui.panel);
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
    if (event.key === "Escape") {
      close();
    } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.composedPath()[0] === ui.question) {
      event.preventDefault(); // Enter 로 묻기, Shift+Enter 로 줄바꿈
      askMore();
    }
  }

  function fitQuestion() {
    ui.question.style.height = "auto";
    ui.question.style.height = `${Math.min(ui.question.scrollHeight, 120)}px`;
  }

  // ---------- 모드 고르기, 본문 읽기 ----------

  async function select(nextMode) {
    const switched = nextMode !== mode;
    if (switched) pinned = false;
    mode = nextMode;
    for (const [key, tab] of Object.entries(ui.tabs)) tab.setAttribute("aria-selected", String(key === mode));
    draw();
    if (switched) ui.scroll.scrollTop = 0; // 다른 답은 맨 위부터

    if (!article) {
      const pageUrl = location.href;
      reading ??= readArticle();
      const found = await reading;
      reading = null;
      if (location.href !== pageUrl) return; // 읽는 사이에 다른 글로 넘어갔다
      article ??= { ...(found ?? { missing: true }), pageUrl }; // pageUrl: 글이 iframe 안에 있어도 이 탭의 주소
      if (!host) return; // 읽는 사이에 닫았다
      draw();
    }
    if (!article.missing && threads[mode].length === 0) generate(mode);
  }

  // 본문을 읽는다. 글이 조금 늦게 뜨는 페이지(나중에 채우는 사이트, iframe 안의 글)가 있어 몇 번 더 읽어 본다.
  async function readArticle() {
    for (let attempt = 0; ; attempt++) {
      const found = await chrome.runtime.sendMessage({ type: "dualtr:extractArticle" }).catch(() => null);
      if (found?.text && found.chars >= config.reader.minChars) return found;
      if (attempt >= 3 || !host) return null;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }

  // ---------- 답 받기 ----------

  function generate(target) {
    const thread = threads[target];
    const prior = thread.map(({ role, content }) => ({ role, content }));
    const entry = { role: "assistant", content: "", state: "streaming" };
    thread.push(entry);

    const finish = (state, error) => {
      if (entry.state !== "streaming") return;
      entry.state = state;
      entry.error = error;
      if (ports[target] === port) ports[target] = null;
      clearInterval(heartbeat);
      port?.disconnect();
      if (target === mode) draw();
    };

    let port = null;
    let heartbeat = 0;
    try {
      port = chrome.runtime.connect({ name: "dualtr:read" });
    } catch {
      finish("error", "확장 프로그램이 새로고침됐습니다. 이 페이지를 새로고침해 주세요.");
      return;
    }
    ports[target] = port;
    entry.stop = () => finish(entry.content ? "done" : "stopped");
    port.onMessage.addListener((message) => {
      if (message.type === "model") {
        if (ui) ui.model.textContent = message.model;
      } else if (message.type === "delta") {
        entry.content += message.text;
        if (target === mode) queueDraw();
      } else if (message.type === "done") {
        finish("done");
      } else if (message.type === "error") {
        finish("error", message.message);
      }
    });
    port.onDisconnect.addListener(() => finish("error", "확장 프로그램과 연결이 끊겼습니다. 다시 시도해 주세요."));
    port.postMessage({
      type: "start",
      mode: target,
      article: { title: article.title, text: article.text, truncated: article.truncated },
      thread: prior,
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

  function stop(target) {
    const thread = threads[target];
    const last = thread.at(-1);
    if (!ports[target] || last?.state !== "streaming") return;
    last.stop();
    if (last.state === "stopped") thread.pop(); // 한 글자도 받기 전에 멈췄다
    if (target === mode && host) draw();
  }

  // 처음부터 다시: 이 모드의 대화를 지우고 첫 답을 새로 받는다. 본문을 못 찾았던 페이지라면 본문부터 다시 읽는다.
  function restart() {
    if (article?.missing) {
      article = null;
      select(mode);
      return;
    }
    stop(mode);
    threads[mode] = [];
    if (article) generate(mode);
  }

  // 실패한 답만 다시 받는다 (앞선 대화는 그대로).
  function retry() {
    const thread = threads[mode];
    if (thread.at(-1)?.state === "error") thread.pop();
    generate(mode);
  }

  function askMore() {
    const question = ui.question.value.trim();
    if (!question || !canAsk()) return;
    threads[mode].push({ role: "user", content: question, state: "done" });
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

  // 마지막 답이 다 온 뒤에만 이어 물을 수 있다.
  const canAsk = () => threads[mode].at(-1)?.role === "assistant" && threads[mode].at(-1).state === "done";

  async function copyAnswer() {
    const answer = threads[mode].findLast((entry) => entry.role === "assistant" && entry.content)?.content;
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer);
    } catch {
      // http 페이지 등 clipboard API 를 쓸 수 없는 곳
      const box = el("textarea", { "aria-hidden": "true" });
      box.value = answer;
      box.style.cssText = "position: fixed; opacity: 0; pointer-events: none;";
      ui.panel.append(box);
      box.select();
      document.execCommand("copy");
      box.remove();
    }
    ui.copy.textContent = "복사했습니다";
    setTimeout(() => ui && (ui.copy.textContent = "답 복사"), 1500);
  }

  // ---------- 그리기 ----------

  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      if (host) drawLast();
    });
  }

  function draw() {
    if (!host) return;
    const readingAt = ui.scroll.scrollTop; // 다시 그려도 읽던 자리는 그대로
    ui.thread.textContent = "";

    if (!article) {
      ui.title.textContent = document.title;
      ui.meta.textContent = "";
      ui.thread.append(el("p", { class: "status", text: "본문을 읽는 중…" }));
    } else if (article.missing) {
      ui.title.textContent = document.title;
      ui.meta.textContent = "";
      ui.thread.append(
        el("p", { class: "empty", text: "이 페이지에서 요약할 본문을 찾지 못했습니다." }),
        el("p", { class: "hint", text: "글 목록이나 검색 결과가 아니라 글 하나를 연 화면에서 다시 열어 보세요." }),
      );
    } else {
      ui.title.textContent = article.title || document.title;
      ui.meta.textContent = article.truncated
        ? `본문이 길어 앞부분 ${article.chars.toLocaleString()}자만 읽었습니다 (전체 ${article.totalChars.toLocaleString()}자)`
        : `본문 ${article.chars.toLocaleString()}자`;
      for (const entry of threads[mode]) ui.thread.append(entryNode(entry));
    }
    ui.scroll.scrollTop = readingAt;
    updateControls();
  }

  // 답이 조각조각 올 때는 마지막 답만 다시 그린다.
  function drawLast() {
    const entry = threads[mode].at(-1);
    const node = ui.thread.lastElementChild;
    if (!entry || !node || entry.role !== "assistant") return draw();
    // 읽는 자리는 건드리지 않는다: 첫 답은 맨 위부터 읽으면 되고, 따라 내려가면 읽던 줄을 놓친다.
    // 이어 물은 뒤에만, 손으로 스크롤하기 전까지 그 질문이 위쪽에 오게 맞춘다.
    node.replaceWith(entryNode(entry));
    if (pinned) showQuestion();
  }

  function entryNode(entry) {
    if (entry.role === "user") return el("p", { class: "question", text: entry.content });

    const node = el("div", { class: "answer", "data-state": entry.state });
    if (entry.content) node.append(...parseMarkdown(entry.content).map(blockNode));
    else if (entry.state === "streaming") node.append(el("p", { class: "status", text: "쓰는 중…" }));

    if (entry.state === "error") {
      const retryButton = el("button", { type: "button", class: "retry", text: "다시 시도" });
      retryButton.addEventListener("click", retry);
      node.append(el("div", { class: "error", role: "alert" }, el("p", { text: entry.error }), retryButton));
    }
    return node;
  }

  // 모델이 쓴 글은 글자로만 넣는다 (innerHTML 을 쓰지 않는다).
  function blockNode(block) {
    switch (block.type) {
      case "heading":
        return el(block.level <= 2 ? "h3" : "h4", {}, ...block.inline.map(inlineNode));
      case "list": {
        const list = el(block.ordered ? "ol" : "ul");
        for (const item of block.items) {
          list.append(el("li", { "data-depth": String(Math.min(item.depth, 3)) }, ...item.inline.map(inlineNode)));
        }
        return list;
      }
      case "code":
        return el("pre", {}, el("code", { text: block.text }));
      case "quote":
        return el("blockquote", {}, ...block.inline.map(inlineNode));
      case "rule":
        return el("hr");
      default:
        return el("p", {}, ...block.inline.map(inlineNode));
    }
  }

  function inlineNode(part) {
    switch (part.type) {
      case "bold":
        return el("strong", { text: part.text });
      case "italic":
        return el("em", { text: part.text });
      case "code":
        return el("code", { text: part.text });
      case "link":
        return el("a", { href: part.href, target: "_blank", rel: "noopener noreferrer", text: part.text });
      default:
        return document.createTextNode(part.text);
    }
  }

  function updateControls() {
    const thread = threads[mode];
    const streaming = !!ports[mode];
    const ready = !!article && !article.missing;
    ui.again.textContent = streaming ? "중지" : article?.missing ? "다시 읽기" : "다시 만들기";
    ui.again.disabled = !article; // 본문을 읽는 중
    ui.copy.disabled = !thread.some((entry) => entry.role === "assistant" && entry.content);
    ui.question.disabled = !ready;
    ui.ask.disabled = !canAsk() || !ui.question.value.trim();
  }
})();
