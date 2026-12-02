// 번역 서버 목록과 "지금 쓸 모델" 선택. chrome.storage.local 에 저장한다.
// 서버는 모두 OpenAI 호환(chat/completions)이다: 로컬 vLLM, 구독 로그인형 프록시(CLIProxyAPI 등), 그 밖의 호환 서버.
// background, 팝업, 설정 화면이 함께 쓴다. 저장소를 읽고 쓰는 두 함수 말고는 순수 함수다.
import { CONFIG } from "./config.js";

const STORAGE_KEY = "settings";

const LOCAL_FILE = "config.local.json";

// 저장소에 올라가는 기본값.
export const DEFAULT_SETTINGS = Object.freeze({
  servers: CONFIG.servers,
  selected: { serverId: CONFIG.servers[0].id, model: CONFIG.servers[0].models[0] ?? "" },
});

// 개인 설정 파일(config.local.json)의 내용으로 기본값을 만든다. 파일이 없거나 쓸 만한 서버가 없으면 위의 기본값.
export function defaultsFrom(local) {
  return normalizeSettings({ servers: local?.servers }, DEFAULT_SETTINGS);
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
  return { servers, selected };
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
  };
}

// 번역 요청(lib/ai-client.js)에 넘길 서버 정보.
export function resolveService(settings, request = CONFIG.request) {
  const server = settings.servers.find((s) => s.id === settings.selected.serverId) ?? settings.servers[0];
  const model = settings.selected.model;
  if (!model) {
    throw Object.assign(new Error("번역 모델을 고르지 않았습니다. 확장 아이콘을 눌러 모델을 선택해 주세요."), {
      code: "NO_MODEL",
    });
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
  if (!Array.isArray(list)) throw new Error("모델 목록 형식이 아닙니다");
  const listed = list.map((m) => m?.id).filter((id) => typeof id === "string" && id);
  return [...new Set([...server.models, ...listed])];
}

export async function loadSettings() {
  return normalizeSettings((await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY], await loadDefaults());
}

export async function saveSettings(settings) {
  const clean = normalizeSettings(settings, await loadDefaults());
  await chrome.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}
