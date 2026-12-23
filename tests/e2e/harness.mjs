// 임시 프로필로 브라우저를 띄우고, 이 폴더의 확장을 올린 뒤 CDP로 조작한다.
// 크롬 정식 빌드는 --load-extension 을 막았으므로 CDP의 Extensions.loadUnpacked 를 쓴다
// (디버깅 파이프 + --enable-unsafe-extension-debugging 필요).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const EXTENSION_DIR = resolve(HERE, "../..");

const BROWSERS = [
  process.env.BROWSER,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(what, fn, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`시간 초과: ${what}`);
    await sleep(200);
  }
}

class Cdp {
  constructor(toBrowser, fromBrowser) {
    this.toBrowser = toBrowser;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    let buffered = Buffer.alloc(0);
    fromBrowser.on("data", (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      for (let end = buffered.indexOf(0); end !== -1; end = buffered.indexOf(0)) {
        this.#receive(JSON.parse(buffered.subarray(0, end).toString("utf8")));
        buffered = buffered.subarray(end + 1);
      }
    });
  }
  #receive(msg) {
    if (!msg.id) return this.listeners.forEach((fn) => fn(msg));
    const { ok, fail } = this.pending.get(msg.id);
    this.pending.delete(msg.id);
    msg.error ? fail(new Error(`${msg.error.message} ${msg.error.data || ""}`)) : ok(msg.result);
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    this.toBrowser.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail }));
  }
  on(fn) {
    this.listeners.push(fn);
  }
  async attach(targetId) {
    return (await this.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  }
  async evaluate(sessionId, expression) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result.value;
  }
}

// lang: 브라우저 화면 언어 ("en-US" 등). 주지 않으면 이 PC 의 언어.
export async function launch({ initialUrl = "about:blank", extensionDir = EXTENSION_DIR, lang, keepPage = () => false } = {}) {
  const browserPath = BROWSERS.find((p) => existsSync(p));
  if (!browserPath) throw new Error("브라우저 실행 파일을 찾지 못했습니다. BROWSER 환경변수로 지정하세요.");

  const profileDir = mkdtempSync(join(tmpdir(), "dualtr-e2e-"));
  const proc = spawn(
    browserPath,
    [
      `--user-data-dir=${profileDir}`,
      "--remote-debugging-pipe",
      "--enable-unsafe-extension-debugging",
      // 창이 가려졌다고 판단되면 브라우저가 화면 갱신을 멈춘다 → 자동 검사에서는 그 판단을 끈다.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-features=CalculateNativeWinOcclusion",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1280,1600",
      ...(lang ? [`--lang=${lang}`] : []),
      ...(process.env.HEADED ? [] : ["--headless=new"]),
      initialUrl,
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const cdp = new Cdp(proc.stdio[3], proc.stdio[4]);

  // 브라우저가 스스로 닫히게 한다. 바로 죽이면(proc.kill) Windows 가 Alt+Tab 에 보여 주던 Edge 탭 목록을
  // 치우지 못해, 이미 없는 테스트 탭("Dual Translate" 등)이 Alt+Tab 에 남는다. 3초 안에 안 닫히면 그때 죽인다.
  const close = async () => {
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    if (proc.exitCode === null) {
      // 답은 기다리지 않는다 (닫히면 오지 않는다). 연결이 이미 끊겨 보내지 못해도 넘어간다.
      Promise.resolve()
        .then(() => cdp.send("Browser.close"))
        .catch(() => {});
      await Promise.race([exited, sleep(3000)]);
    }
    if (proc.exitCode === null) proc.kill();
    await sleep(500);
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {}
  };

  try {
    const { product } = await cdp.send("Browser.getVersion");

    // 임시 프로필에도 이 PC에 깔린 다른 확장(레지스트리·정책으로 설치되는 것)이 따라 들어와
    // "설치 완료" 탭을 띄우고, 그 탭이 앞으로 나오면서 검사 중인 탭을 가린다 (가려진 탭은 화면을
    // 그리지 않아 번역이 시작되지 않는다). → 우리가 열지 않은 탭은 바로 닫고, 검사 중인 탭을 다시 앞으로.
    const ours = new Set(); // 우리가 연 탭
    const strays = []; // 우리가 열지 않은 탭의 주소 (확장이 스스로 연 설정 화면 등)
    let creating = 0; // 탭을 여는 중 (id 를 아직 모른다)
    let currentSession = null;
    cdp.on(async (msg) => {
      if (msg.method !== "Target.targetCreated") return;
      const { type, targetId } = msg.params.targetInfo;
      if (type !== "page") return;
      while (creating > 0) await sleep(50); // 우리가 방금 연 탭인지 알 수 있을 때까지
      if (ours.has(targetId)) return;
      let { url } = msg.params.targetInfo;
      if (!url || url === "about:blank") {
        await sleep(300); // 확장이 연 탭은 잠깐 빈 페이지였다가 넘어간다
        url = (await cdp.send("Target.getTargetInfo", { targetId }).catch(() => null))?.targetInfo.url ?? url;
      }
      if (keepPage(url)) return;
      strays.push(url);
      cdp
        .send("Target.closeTarget", { targetId })
        .then(() => currentSession && cdp.send("Page.bringToFront", {}, currentSession))
        .catch(() => {});
    });

    // url 을 주면 그 주소로 넘어간 뒤까지 기다린다: 새 탭은 잠깐 빈 페이지(about:blank)였다가 넘어가는데,
    // 그 빈 페이지도 "다 뜬" 상태라서 그것만 보면 넘어가기 전에 검사가 시작될 수 있다.
    const attachPage = async (targetId, url) => {
      const session = await cdp.attach(targetId);
      const arrived = url && url !== "about:blank" ? " && location.href !== 'about:blank'" : "";
      await waitFor("페이지 로드", () => cdp.evaluate(session, "document.readyState === 'complete'" + arrived).catch(() => false));
      const front = () => {
        currentSession = session;
        return cdp.send("Page.bringToFront", {}, session);
      };
      currentSession = session;
      return {
        targetId,
        session,
        eval: (expr) => cdp.evaluate(session, expr),
        // 가려진 탭은 화면을 그리지 않아 번역이 시작되지 않는다 → 검사 전에 앞으로 가져온다.
        front,
        close: () => cdp.send("Target.closeTarget", { targetId }),
      };
    };
    // 처음 열린 탭이 다 뜬 뒤에 확장을 올린다 → 이 탭에는 content script 가 없다
    // (브라우저는 새로 올린 확장의 content script 를 이미 열린 탭에 넣어 주지 않는다).
    const initialTarget = await waitFor("첫 탭", async () =>
      (await cdp.send("Target.getTargets")).targetInfos.find((t) => t.type === "page"),
    );
    ours.add(initialTarget.targetId);
    const initialPage = await attachPage(initialTarget.targetId);
    await cdp.send("Target.setDiscoverTargets", { discover: true }); // 이미 열려 있는 탭도 함께 알려 준다

    const { id: extensionId } = await cdp.send("Extensions.loadUnpacked", { path: extensionDir });
    const workerTarget = await waitFor(
      "확장 service worker 기동",
      async () =>
        (await cdp.send("Target.getTargets")).targetInfos.find(
          (t) => t.type === "service_worker" && t.url.startsWith(`chrome-extension://${extensionId}/`),
        ),
      20000,
    );
    // 붙어 있는 동안에는 service worker가 잠들지 않는다.
    const worker = await cdp.attach(workerTarget.targetId);
    await waitFor(
      "service worker 준비",
      () => cdp.evaluate(worker, "typeof chrome !== 'undefined' && !!chrome.commands?.onCommand").catch(() => false),
      20000,
    );

    const openPage = async (url) => {
      creating++;
      let targetId;
      try {
        ({ targetId } = await cdp.send("Target.createTarget", { url }));
        ours.add(targetId);
      } finally {
        creating--;
      }
      const page = await attachPage(targetId, url);
      await sleep(500); // document_idle 에 content script 가 들어갈 시간
      return page;
    };

    // 확장이 연 탭에 붙는다 (launch 의 keepPage 가 남겨 둔 것).
    const pageAt = async (urlPrefix) => {
      const target = await waitFor(`확장이 연 탭 ${urlPrefix}`, async () =>
        (await cdp.send("Target.getTargets")).targetInfos.find((info) => info.type === "page" && info.url.startsWith(urlPrefix)),
      );
      ours.add(target.targetId);
      return attachPage(target.targetId, target.url);
    };

    // 단축키(Alt+A)와 같은 경로: 켜기/끄기 명령 이벤트를 발생시킨다. 탭 id를 돌려준다.
    // (아이콘을 누르면 팝업이 뜬다. 팝업은 popupUrl 로 일반 탭처럼 열어 검사한다.)
    const clickAction = (urlPrefix) =>
      cdp.evaluate(
        worker,
        `(async () => {
          const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(urlPrefix)} + "*" });
          chrome.commands.onCommand.dispatch("toggle-translation", tab);
          return tab.id;
        })()`,
      );
    // 다른 단축키 명령 (summarize-page 등), 페이지 우클릭 메뉴와 같은 경로.
    const command = (name, urlPrefix) =>
      cdp.evaluate(
        worker,
        `(async () => {
          const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(urlPrefix)} + "*" });
          chrome.commands.onCommand.dispatch(${JSON.stringify(name)}, tab);
          return tab.id;
        })()`,
      );
    // info: 링크 주소(linkUrl), 선택한 글(selectionText) 등 브라우저가 함께 주는 것
    const contextMenu = (menuItemId, urlPrefix, info = {}) =>
      cdp.evaluate(
        worker,
        `(async () => {
          const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(urlPrefix)} + "*" });
          chrome.contextMenus.onClicked.dispatch(${JSON.stringify({ menuItemId, ...info })}, tab);
          return tab.id;
        })()`,
      );
    const tabIdOf = (urlPrefix) =>
      cdp.evaluate(worker, `chrome.tabs.query({ url: ${JSON.stringify(urlPrefix)} + "*" }).then(([tab]) => tab?.id)`);
    const badge = (tabId) => cdp.evaluate(worker, `chrome.action.getBadgeText({ tabId: ${tabId} })`);
    const popupUrl = (tabId) => `chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`;
    const extensionUrl = (path) => `chrome-extension://${extensionId}/${path}`;

    return { cdp, product, worker, openPage, pageAt, initialPage, clickAction, command, contextMenu, tabIdOf, popupUrl, extensionUrl, strays, badge, close };
  } catch (err) {
    await close();
    throw err;
  }
}
