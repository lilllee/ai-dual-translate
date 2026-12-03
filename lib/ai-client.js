// OpenAI 호환 chat/completions 호출. background(service worker)에서 쓴다.
import { buildMessages } from "./prompts.js";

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
  if (!translation) throw new TranslateError("BAD_RESPONSE", "모델 서버가 빈 응답을 돌려주었습니다.");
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
    if (signal?.aborted) throw new TranslateError("ABORTED", "요청을 그만두었습니다.");
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      throw new TranslateError(
        "TIMEOUT",
        `모델 서버가 ${Math.round(service.requestTimeoutMs / 1000)}초 안에 응답하지 않았습니다.`,
      );
    }
    throw new TranslateError("NETWORK_ERROR", `모델 서버에 연결할 수 없습니다: ${service.apiUrl}`);
  }

  if (/^\s*</.test(raw)) {
    throw new TranslateError(
      "NOT_API",
      `이 주소는 OpenAI 호환 API가 아닙니다. 포트를 확인하세요: ${service.apiUrl}`,
    );
  }
  if (!response.ok) {
    const detail = safeJson(raw)?.error?.message || raw.slice(0, 200);
    throw new TranslateError(
      response.status >= 500 || response.status === 429 ? "SERVER_ERROR" : "HTTP_ERROR",
      `모델 서버 오류 (HTTP ${response.status}): ${detail}`,
    );
  }
  const content = safeJson(raw)?.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new TranslateError("BAD_RESPONSE", "모델 서버 응답 형식을 이해할 수 없습니다.");
  }
  if (content) onDelta?.(content);
  return content;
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
