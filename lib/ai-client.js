// OpenAI 호환 chat/completions 호출. background(service worker)에서 쓴다.
import { buildMessages } from "./prompts.js";
import "../content/i18n.js"; // 화면 문구

const { t } = globalThis.__dualtrI18n;

export class TranslateError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "TranslateError";
    this.code = code;
  }
}

const RETRYABLE = new Set(["NETWORK_ERROR", "SERVER_ERROR"]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 문단 배열을 번역해 같은 길이·같은 순서의 배열로 돌려준다.
 * 여러 문단은 한 번에 보내고, 응답 문단 수가 맞지 않으면 하나씩 다시 요청한다.
 */
export async function translateTexts(texts, config, { fetch = globalThis.fetch } = {}) {
  if (texts.length === 0) return [];
  if (texts.length === 1) return [await translateOne(texts[0], config, fetch)];

  const content = await requestWithRetry(texts, config, fetch);
  const pieces = splitParagraphs(content);
  if (pieces.length === texts.length) return pieces;

  // 문단 수가 다르면 어느 번역이 어느 원문 것인지 알 수 없다 → 하나씩 따로.
  const result = [];
  for (const text of texts) result.push(await translateOne(text, config, fetch));
  return result;
}

async function translateOne(text, config, fetch) {
  const translation = cleanTranslation(await requestWithRetry([text], config, fetch));
  if (!translation) throw new TranslateError("BAD_RESPONSE", t("errEmpty"));
  return translation;
}

function splitParagraphs(content) {
  return cleanTranslation(content)
    .split(/^[ \t]*%%[ \t]*$/m)
    .map(cleanTranslation)
    .filter(Boolean);
}

function cleanTranslation(text) {
  return text
    .trim()
    .replace(/^```[^\n]*\n?/, "")
    .replace(/\n?```$/, "")
    .trim()
    .replace(/^#{1,6}\s+/, "");
}

async function requestWithRetry(texts, config, fetch) {
  const { retry = 0, retryDelayMs = 500 } = config.service;
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestOnce(texts, config, fetch);
    } catch (err) {
      if (attempt >= retry || !RETRYABLE.has(err.code)) throw err;
      await sleep(retryDelayMs);
    }
  }
}

function requestOnce(texts, config, fetch) {
  return chat(buildMessages(texts, config.targetLanguage.name), config.service, { fetch });
}

/**
 * 대화(messages)를 보내고 답 전체를 돌려준다. 번역과 읽기 패널(요약·분석)이 함께 쓴다.
 * onDelta: 답이 조각으로 올 때마다 불린다 (화면에 쓰는 대로 보여 줄 때).
 * signal: 사용자가 그만둘 때 쓰는 신호. 그만두면 ABORTED 오류.
 */
export async function chat(messages, service, { fetch = globalThis.fetch, onDelta, signal } = {}) {
  const body = {
    model: service.model,
    messages,
    // 스트리밍으로 받는다: MV3 service worker는 fetch 응답이 30초 안에 시작되지 않으면 종료된다.
    stream: true,
    ...service.bodyConfigs, // 서버별 추가 값 (temperature, max_tokens, vLLM 전용 항목 등)
  };
  const headers = { "Content-Type": "application/json" };
  if (service.apiKey) headers.Authorization = `Bearer ${service.apiKey}`;
  const timeout = AbortSignal.timeout(service.requestTimeoutMs);

  let response;
  let raw;
  try {
    response = await fetch(service.apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const contentType = response.headers.get("content-type") || "";
    if (response.ok && contentType.includes("text/event-stream")) return await readEventStream(response, onDelta);
    raw = await response.text();
  } catch (err) {
    if (err instanceof TranslateError) throw err;
    if (signal?.aborted) throw new TranslateError("ABORTED", t("errAborted"));
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      throw new TranslateError("TIMEOUT", t("errTimeout", { seconds: Math.round(service.requestTimeoutMs / 1000) }));
    }
    throw new TranslateError("NETWORK_ERROR", t("errNetwork", { url: service.apiUrl }));
  }

  if (/^\s*</.test(raw)) {
    throw new TranslateError("NOT_API", t("errNotApi", { url: service.apiUrl }));
  }
  if (!response.ok) throw httpError(response.status, raw, service);
  const content = safeJson(raw)?.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new TranslateError("BAD_RESPONSE", t("errBadResponse"));
  }
  if (content) onDelta?.(content);
  return content;
}

// 실패한 응답을 "무엇을 하면 되는지"가 보이는 오류로 바꾼다.
function httpError(status, raw, service) {
  const error = safeJson(raw)?.error;
  const detail = (typeof error === "string" ? error : error?.message) || raw.trim().slice(0, 200);
  if (status === 401) return new TranslateError("UNAUTHORIZED", t("errUnauthorized", { detail }).trim());
  if (status === 404) return new TranslateError("NOT_FOUND", t("errNotFound", { model: service.model, detail }).trim());
  // 이유 없이 403 만 돌려주는 것은 서버가 확장에서 온 요청(Origin: chrome-extension://…)을 막은 것이다.
  // Ollama 가 그렇다: 모델 목록(GET)은 주지만 요청(POST)은 OLLAMA_ORIGINS 로 허락해야 받는다.
  if (status === 403 && !detail) return new TranslateError("ORIGIN_BLOCKED", t("errOriginBlocked"));
  return new TranslateError(status >= 500 || status === 429 ? "SERVER_ERROR" : "HTTP_ERROR", t("errHttp", { status, detail }));
}

// SSE(text/event-stream)를 읽어 delta.content만 이어 붙인다. reasoning 계열 필드는 버린다.
async function readEventStream(response, onDelta) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";

  const consume = (line) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    const delta = safeJson(data)?.choices?.[0]?.delta?.content;
    if (typeof delta !== "string" || !delta) return;
    content += delta;
    onDelta?.(delta);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    lines.forEach(consume);
  }
  consume(buffer + decoder.decode());
  return content;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
