// 모델 서버 목록, "지금 쓸 모델" 선택, 번역할 언어. chrome.storage.local 에 저장한다.
// 모델 선택은 둘이다: selected = 번역 모델(문단 번역), selectedRead = 분석 모델(요약·분석·인사이트·이어 묻기·노트의 키워드).
// 서버는 모두 OpenAI 호환(chat/completions)이다: 로컬 vLLM, 구독 로그인형 프록시(CLIProxyAPI 등), 그 밖의 호환 서버.
// background, 팝업, 설정 화면이 함께 쓴다.
import { cleanGlossary } from "./glossary.js";
import { CONFIG } from "./config.js";
import "../content/i18n.js"; // 화면 문구

const { t } = globalThis.__dualtrI18n;

const STORAGE_KEY = "settings";

const LOCAL_FILE = "config.local.json";

// 브라우저 언어 표시("ko-KR" 등)에 맞는 번역할 언어. 목록에 없으면 영어.
export function defaultTargetLanguage(uiLanguage) {
  const tag = String(uiLanguage ?? "").toLowerCase();
  const codes = CONFIG.languages.map((language) => language.code);
  if (tag.startsWith("zh")) return /-(tw|hk|mo|hant)/.test(tag) ? "zh-TW" : "zh-CN";
  return codes.find((code) => code.toLowerCase() === tag.split("-")[0]) ?? "en";
}

// Obsidian 에 남길 때 노트를 두는 하위 폴더의 처음 이름. 화면 언어를 따른다.
export function defaultNotesFolder(uiLanguage) {
  return String(uiLanguage ?? "").toLowerCase().startsWith("ko") ? "읽은 글" : "Reading";
}

// 하위 폴더 이름은 한 단계 이름만 받는다: 경로 구분자와 파일 이름에 못 쓰는 글자를 빼서, 고른 폴더 밖이나 더 깊은 곳을 가리킬 수 없게 한다.
// 앞의 점도 뗀다 (점으로 시작하는 폴더는 Obsidian 이 보여 주지 않는다).
export function cleanFolderName(raw, fallback) {
  if (typeof raw !== "string") return fallback;
  const name = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 60)
    .replace(/[. ]+$/, "");
  return name || fallback;
}

// 저장소에 올라가는 기본값.
const uiLanguage = globalThis.chrome?.i18n?.getUILanguage?.();
export const DEFAULT_SETTINGS = Object.freeze({
  servers: CONFIG.servers.map((server, index) => normalizeServer(server, index)),
  selected: { serverId: CONFIG.servers[0].id, model: CONFIG.servers[0].models[0] ?? "" },
  selectedRead: { serverId: CONFIG.servers[0].id, model: CONFIG.servers[0].models[0] ?? "" },
  targetLanguage: defaultTargetLanguage(uiLanguage),
  notesFolder: defaultNotesFolder(uiLanguage),
  glossary: Object.freeze([]), // 용어집: [{ from, to }] (lib/glossary.js)
  autoSites: Object.freeze([]), // 열면 저절로 번역하는 사이트 (siteOf 의 이름)
  compareNotes: true, // 인사이트를 만들 때 전에 남긴 노트와 비교할지 (노트의 한 줄과 인사이트가 분석 모델로 간다)
  panelPlace: "page", // 읽기 패널을 띄울 자리: "page" 페이지 위 | "side" 브라우저의 사이드 패널
});

// 주소의 사이트 이름: "https://www.example.com/post" → "example.com". 웹 페이지가 아니면 null.
export function siteOf(url) {
  if (!/^https?:\/\//i.test(url ?? "")) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

// 손으로 적은 목록도 받는다: 주소를 통째로 붙여 넣어도 되고, 빈 줄과 겹친 것은 버린다.
function cleanSites(raw) {
  if (!Array.isArray(raw)) return [];
  const sites = raw.filter((line) => typeof line === "string" && line.trim()).map((line) => siteOf(/^https?:/i.test(line.trim()) ? line.trim() : `https://${line.trim()}`));
  return [...new Set(sites.filter(Boolean))];
}

// 고른 언어의 { code, name }. name 은 프롬프트에 쓰는 영어 이름.
export function targetLanguageOf(settings) {
  const { code, name } = CONFIG.languages.find((language) => language.code === settings.targetLanguage) ?? CONFIG.languages[1];
  return { code, name };
}

// 개인 설정 파일(config.local.json)의 내용으로 기본값을 만든다. 파일이 없거나 쓸 만한 서버가 없으면 위의 기본값.
export function defaultsFrom(local) {
  return normalizeSettings({ servers: local?.servers, targetLanguage: local?.targetLanguage }, DEFAULT_SETTINGS);
}

let defaults; // 한 번만 읽는다
export function loadDefaults() {
  defaults ??= fetch(chrome.runtime.getURL(LOCAL_FILE))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null) // 파일이 없는 것이 보통이다
    .then(defaultsFrom);
  return defaults;
}

// "http://host:8000", "http://host:8000/v1", ".../v1/chat/completions" 어느 쪽으로 적어도 된다.
export function endpoints(baseUrl) {
  let base = String(baseUrl)
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(chat\/completions|models)$/, "");
  if (!new URL(base).pathname.replace(/\/+$/, "")) base += "/v1"; // 경로 없이 호스트만 적은 경우
  return { chat: `${base}/chat/completions`, models: `${base}/models` };
}

// 저장된 값을 믿을 수 있는 모양으로 정리한다. 없거나 망가졌으면 기본값.
export function normalizeSettings(raw, fallback = DEFAULT_SETTINGS) {
  let servers = (Array.isArray(raw?.servers) ? raw.servers : []).map(normalizeServer).filter(Boolean);
  if (servers.length === 0) servers = structuredClone(fallback.servers);
  // 저장된 값이 개인 설정 파일(config.local.json)보다 우선이라, 설정을 한 번 저장한 뒤에 파일에 적은 키는 쓰이지 않았다
  // (서버는 키 없는 요청을 401로 거부한다). 키가 비어 있을 때만, 같은 서버(id 와 주소가 같은 것)의 파일 키를 쓴다.
  // 주소가 다르면 쓰지 않는다: 파일에 적은 키를 다른 서버로 보내면 안 된다.
  servers = servers.map((server) => {
    if (server.apiKey) return server;
    const same = fallback.servers.find((other) => other.id === server.id && endpoints(other.baseUrl).chat === endpoints(server.baseUrl).chat);
    return same?.apiKey ? { ...server, apiKey: same.apiKey } : server;
  });

  const wanted = raw?.selected;
  const chosen = servers.find((s) => s.id === wanted?.serverId);
  const selected = chosen
    ? { serverId: chosen.id, model: typeof wanted.model === "string" ? wanted.model : "" }
    : { serverId: servers[0].id, model: servers[0].models[0] ?? "" };
  // 분석 모델을 따로 고른 적이 없거나 그 서버가 사라졌으면 번역 모델을 따른다 (그래서 예전 설정은 전과 똑같이 돈다).
  // 모델이 빈 값인 것도 고른 적이 없는 것이다: 아무것도 고르지 않은 채 저장된 설정(새로 설치, "기본값으로")에서
  // 팝업으로 모델을 한 번 고르면 요약도 그 모델로 되어야 한다.
  const wantedRead = raw?.selectedRead;
  const chosenRead = servers.find((s) => s.id === wantedRead?.serverId);
  const selectedRead =
    chosenRead && typeof wantedRead.model === "string" && wantedRead.model
      ? { serverId: chosenRead.id, model: wantedRead.model }
      : { ...selected };
  const known = CONFIG.languages.some((language) => language.code === raw?.targetLanguage);
  return {
    servers,
    selected,
    selectedRead,
    targetLanguage: known ? raw.targetLanguage : fallback.targetLanguage,
    notesFolder: cleanFolderName(raw?.notesFolder, fallback.notesFolder),
    glossary: cleanGlossary(raw?.glossary),
    autoSites: cleanSites(raw?.autoSites),
    compareNotes: raw?.compareNotes !== false,
    panelPlace: raw?.panelPlace === "side" ? "side" : "page",
  };
}

function normalizeServer(raw, index) {
  const baseUrl = typeof raw?.baseUrl === "string" ? raw.baseUrl.trim() : "";
  let host;
  try {
    host = new URL(baseUrl).host;
  } catch {
    return null; // 주소가 없거나 주소 모양이 아니다
  }
  const models = Array.isArray(raw.models)
    ? [...new Set(raw.models.filter((m) => typeof m === "string").map((m) => m.trim()).filter(Boolean))]
    : [];
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `server-${index + 1}-${host}`,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : host,
    baseUrl,
    apiKey: typeof raw.apiKey === "string" ? raw.apiKey.trim() : "",
    body: raw.body && typeof raw.body === "object" && !Array.isArray(raw.body) ? raw.body : {},
    models,
    concurrency: Number.isFinite(raw.concurrency)
      ? Math.min(8, Math.max(1, Math.floor(raw.concurrency)))
      : CONFIG.batch.maxConcurrentRequests,
  };
}

// 선택(selected 또는 selectedRead)이 가리키는 서버. 사라졌으면 첫 서버를 쓴다.
function serverOf(settings, choice) {
  return settings.servers.find((s) => s.id === choice?.serverId) ?? settings.servers[0];
}

// 번역 모델의 서버.
function selectedServer(settings) {
  return serverOf(settings, settings.selected);
}

// 서버마다 함께 처리할 수 있는 요청 수가 다르므로 요청 수만 바꾼다.
export function batchFor(settings, batch = CONFIG.batch) {
  return { ...batch, maxConcurrentRequests: selectedServer(settings)?.concurrency ?? batch.maxConcurrentRequests };
}

// 번역 요청(lib/ai-client.js)에 넘길 서버 정보.
export function resolveService(settings, request = CONFIG.request) {
  return serviceFor(settings, settings.selected, request);
}

// 읽기 패널(요약·분석·인사이트·이어 묻기)과 노트의 키워드 요청에 넘길 서버 정보: 분석 모델.
export function resolveReadService(settings, request = CONFIG.request) {
  return serviceFor(settings, settings.selectedRead, request);
}

function serviceFor(settings, choice, request) {
  const server = serverOf(settings, choice);
  const model = choice?.model;
  if (!model) {
    throw Object.assign(new Error(t("errNoModel")), { code: "NO_MODEL" });
  }
  return { apiUrl: endpoints(server.baseUrl).chat, apiKey: server.apiKey, model, bodyConfigs: server.body, ...request };
}

// 서버가 알려 주는 모델 목록(GET /models). 직접 적어 둔 모델을 앞에 둔다. 닿지 않으면 던진다.
export async function fetchModels(server, { fetch = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const response = await fetch(endpoints(server.baseUrl).models, {
    headers: server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {},
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const list = (await response.json())?.data; // HTML 등 JSON 이 아니면 여기서 던진다
  if (!Array.isArray(list)) throw new Error(t("errModelList"));
  const listed = list.map((m) => m?.id).filter((id) => typeof id === "string" && id);
  return [...new Set([...server.models, ...listed])];
}

// 요청(POST)을 받아 주는지 본다. 모델 목록(GET)은 주면서 확장에서 온 요청은 막는 서버가 있다 (Ollama 의 출처 검사).
// 빈 요청을 보내므로 모델은 돌지 않는다: 받아 주는 서버는 "모델이 없다"(400 등)고 답한다.
export async function probeChat(server, { fetch = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const response = await fetch(endpoints(server.baseUrl).chat, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {}) },
    body: "{}",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 401) throw Object.assign(new Error(t("testBadKey")), { code: "UNAUTHORIZED" });
  if (response.status === 403 && !(await response.text()).trim()) {
    throw Object.assign(new Error(t("testBlocked")), { code: "ORIGIN_BLOCKED" });
  }
}

// 빈 요청으로는 알 수 없는 모델 이름과 추론 지연을 짧은 번역으로 확인한다.
export async function probeTranslate(server, model, { fetch = globalThis.fetch, timeoutMs = 20000, now = Date.now } = {}) {
  const messages = [
    { role: "system", content: "Translate the user's sentence from English into Korean." },
    { role: "user", content: "Hello, world." },
  ];
  const url = endpoints(server.baseUrl).chat;
  const body = JSON.stringify({ model, messages, stream: false, ...server.body });
  const signal = AbortSignal.timeout(timeoutMs);
  const started = now();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {}) },
      body,
      signal,
    });
    if (response.status === 401) throw Object.assign(new Error(t("testBadKey")), { code: "UNAUTHORIZED" });
    if (response.status === 404) throw Object.assign(new Error(t("testNoModel", { model })), { code: "NOT_FOUND" });
    if (!response.ok) {
      const detail = (await response.text()).trim().slice(0, 200);
      if (response.status === 403 && !detail) {
        throw Object.assign(new Error(t("testBlocked")), { code: "ORIGIN_BLOCKED" });
      }
      throw Object.assign(new Error(t("testHttp", { status: response.status, detail })), { code: "HTTP_ERROR" });
    }
    const payload = await response.json().catch(() => null);
    const ms = now() - started;
    const message = payload?.choices?.[0]?.message;
    if (typeof message?.content !== "string") {
      throw Object.assign(new Error(t("testBadReply")), { code: "BAD_RESPONSE" });
    }
    const reasoning = [message.reasoning_content, message.reasoning].some((value) => value != null && value !== "")
      || message.content.includes("<think>");
    return { ms, reasoning };
  } catch (err) {
    if (signal.aborted || err.name === "TimeoutError") {
      throw Object.assign(new Error(t("testTimeout", { seconds: timeoutMs / 1000 })), { code: "TIMEOUT" });
    }
    if (err.code) throw err;
    throw Object.assign(new Error(t("testFail", { reason: err.message })), { code: "HTTP_ERROR" });
  }
}

// 실제로 쓸 모델부터 확인해야 틀린 모델 이름을 찾을 수 있다: 이 서버에서 고른 번역 모델, 없으면 이 서버에서 고른 분석 모델.
export function probeModelFor(server, settings, listed) {
  for (const choice of [settings.selected, settings.selectedRead]) {
    if (choice?.serverId === server.id && choice.model) return choice.model;
  }
  return server.models[0] ?? listed[0] ?? "";
}

// 응답이 빨라도 추론이 보이면 끄는 방법을 알려 준다.
export function probeAdvice({ ms, reasoning }, { slowMs = 3000 } = {}) {
  if (reasoning) return "reasoning";
  return ms >= slowMs ? "slow" : "ok";
}

export async function loadSettings() {
  return normalizeSettings((await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY], await loadDefaults());
}

export async function saveSettings(settings) {
  const clean = normalizeSettings(settings, await loadDefaults());
  await chrome.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}
