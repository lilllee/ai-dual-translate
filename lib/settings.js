// 모델 서버 목록, "지금 쓸 모델" 선택, 번역할 언어. chrome.storage.local 에 저장한다.
// 서버는 모두 OpenAI 호환(chat/completions)이다: 로컬 vLLM, 구독 로그인형 프록시(CLIProxyAPI 등), 그 밖의 호환 서버.
// background, 팝업, 설정 화면이 함께 쓴다.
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

// 저장소에 올라가는 기본값.
export const DEFAULT_SETTINGS = Object.freeze({
  servers: CONFIG.servers.map((server, index) => normalizeServer(server, index)),
  selected: { serverId: CONFIG.servers[0].id, model: CONFIG.servers[0].models[0] ?? "" },
  targetLanguage: defaultTargetLanguage(globalThis.chrome?.i18n?.getUILanguage?.()),
});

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

  const wanted = raw?.selected;
  const chosen = servers.find((s) => s.id === wanted?.serverId);
  const selected = chosen
    ? { serverId: chosen.id, model: typeof wanted.model === "string" ? wanted.model : "" }
    : { serverId: servers[0].id, model: servers[0].models[0] ?? "" };
  const known = CONFIG.languages.some((language) => language.code === raw?.targetLanguage);
  return { servers, selected, targetLanguage: known ? raw.targetLanguage : fallback.targetLanguage };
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

// 선택한 서버가 사라졌으면 첫 서버를 쓴다.
function selectedServer(settings) {
  return settings.servers.find((s) => s.id === settings.selected.serverId) ?? settings.servers[0];
}

// 서버마다 함께 처리할 수 있는 요청 수가 다르므로 요청 수만 바꾼다.
export function batchFor(settings, batch = CONFIG.batch) {
  return { ...batch, maxConcurrentRequests: selectedServer(settings)?.concurrency ?? batch.maxConcurrentRequests };
}

// 번역 요청(lib/ai-client.js)에 넘길 서버 정보.
export function resolveService(settings, request = CONFIG.request) {
  const server = selectedServer(settings);
  const model = settings.selected.model;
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

// 실제 번역에 쓸 모델부터 확인해야 틀린 모델 이름을 찾을 수 있다.
export function probeModelFor(server, settings, listed) {
  const { serverId, model } = settings.selected;
  if (serverId === server.id && model) return model;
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
